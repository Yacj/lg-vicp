import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { aiConversations, aiMessages } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { platformProjectScopeWhere } from "../projects/project.service.js";
import { buildDateSeries } from "../workbench/workbench.service.js";

/**
 * 平台 Token 用量。
 *
 * 口径与工作台 Token 合计一致：只统计 `ai_messages.role = ASSISTANT` 的
 * `token_input` / `token_output`。`reasoning_tokens` 已包含在输出里，不能再加一次。
 * 内部语义解析等未写入消息表的调用不在账内，因此数字是主回答链路的下界。
 * 范围按会话归属人收窄：平台级账号看全部，其余账号只看自己的会话。
 */

const TREND_TIMEZONE = "Asia/Shanghai";
const DAY_MS = 86_400_000;
const TOKEN_CACHE_TTL_SECONDS = 60;
/** 「全部」的按日图最多铺最近这么多天，更早的消耗仍计入合计 */
const MAX_ALL_TIME_CHART_DAYS = 366;

export const USAGE_DAY_OPTIONS = [7, 30, 90, 0] as const;
export type UsageDays = (typeof USAGE_DAY_OPTIONS)[number];

const SCENE_LABELS: Record<string, string> = {
  general_chat: "通用问答",
  project_design: "项目分析",
  material_compare: "材料对比",
  product_consultation: "产品咨询",
  standard_qa: "规范查询",
  report_generate: "报告生成",
  information_extract: "信息抽取",
  conversation_title: "会话标题生成",
  knowledge_qa: "知识查询",
  thermal_calculation: "热工计算",
  vision_understanding: "图片理解",
  collection_agent: "采集助手"
};

export interface UsageDailyPoint {
  date: string;
  tokensInput: number;
  tokensOutput: number;
}

export interface UsageBreakdown {
  answers: number;
  tokensInput: number;
  tokensOutput: number;
}

export interface UsageSceneBreakdown extends UsageBreakdown {
  scene: string;
  label: string;
}

export interface UsageModelBreakdown extends UsageBreakdown {
  model: string | null;
  label: string;
}

export interface AiUsageSummary {
  days: UsageDays;
  scope: { mode: "PLATFORM" | "SELF"; label: string };
  note: string;
  /** 按日图被截断时的说明；未截断为 null */
  dailyNote: string | null;
  totals: UsageBreakdown;
  daily: UsageDailyPoint[];
  byScene: UsageSceneBreakdown[];
  byModel: UsageModelBreakdown[];
}

export interface AiUsageRecord {
  id: string;
  conversationId: string;
  createdAt: Date;
  scene: string;
  sceneLabel: string;
  model: string | null;
  modelLabel: string;
  tokenInput: number;
  tokenOutput: number;
  durationMs: number | null;
}

type ScopeUser = Pick<AuthUser, "id" | "role" | "clientType">;

export function isUsagePlatformWide(user: ScopeUser): boolean {
  return platformProjectScopeWhere(user) === undefined;
}

/** 非平台账号按会话归属人收窄；平台级账号不附加条件 */
export function usageConversationScope(user: ScopeUser) {
  return isUsagePlatformWide(user) ? undefined : eq(aiConversations.userId, user.id);
}

export function sceneLabel(scene: string): string {
  return SCENE_LABELS[scene] ?? scene;
}

export function modelLabel(model: string | null): string {
  const text = model?.trim();
  return text ? text : "未记录模型";
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function shanghaiMidnight(dateText: string): Date {
  return new Date(`${dateText}T00:00:00+08:00`);
}

/** 闭区间日期序列（含首尾）。非法或倒置时退回单日，避免补点死循环。 */
export function enumerateDates(start: string, end: string): string[] {
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return [end];
  }
  const dates: string[] = [];
  for (let cursor = startMs; cursor <= endMs && dates.length < 4000; cursor += DAY_MS) {
    dates.push(new Date(cursor).toISOString().slice(0, 10));
  }
  return dates;
}

export function fillDailyTokens(
  dates: string[],
  rows: Array<{ date: string; tokensInput: number; tokensOutput: number }>
): UsageDailyPoint[] {
  const map = new Map(rows.map((row) => [row.date, row]));
  return dates.map((date) => {
    const row = map.get(date);
    return {
      date,
      tokensInput: row?.tokensInput ?? 0,
      tokensOutput: row?.tokensOutput ?? 0
    };
  });
}

function usageScopeMeta(user: ScopeUser): AiUsageSummary["scope"] {
  return isUsagePlatformWide(user)
    ? { mode: "PLATFORM", label: "全平台数据" }
    : { mode: "SELF", label: "仅我的可见范围" };
}

function rangeStartOf(days: UsageDays, now: Date): Date | undefined {
  if (days === 0) return undefined;
  const series = buildDateSeries(days, now);
  const first = series[0];
  return first ? shanghaiMidnight(first) : undefined;
}

/** 主回答用量过滤。选择列只含 token_input / token_output，测试据此确认不计 reasoning。 */
export function assistantUsageWhere(user: ScopeUser, rangeStart?: Date) {
  return and(
    eq(aiMessages.role, "ASSISTANT"),
    isNull(aiConversations.deletedAt),
    usageConversationScope(user),
    rangeStart ? gte(aiMessages.createdAt, rangeStart) : undefined
  );
}

function dayBucket() {
  return sql<string>`to_char(${aiMessages.createdAt} AT TIME ZONE ${TREND_TIMEZONE}, 'YYYY-MM-DD')`.as("bucket");
}

function usageCacheKey(user: ScopeUser): string {
  return `ai-usage:summary:v1:${isUsagePlatformWide(user) ? "platform" : `user:${user.id}`}`;
}

function isCachedSummary(value: unknown): value is AiUsageSummary {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<AiUsageSummary>;
  return Array.isArray(row.daily)
    && Array.isArray(row.byScene)
    && Array.isArray(row.byModel)
    && typeof row.totals?.answers === "number";
}

async function querySummary(app: FastifyInstance, user: ScopeUser, days: UsageDays, now: Date): Promise<AiUsageSummary> {
  const rangeStart = rangeStartOf(days, now);
  const where = assistantUsageWhere(user, rangeStart);
  const bucket = dayBucket();

  const [totalsRows, dailyRows, sceneRows, modelRows] = await Promise.all([
    app.db.select({
      answers: count(),
      input: sql<string>`coalesce(sum(${aiMessages.tokenInput}), 0)`,
      output: sql<string>`coalesce(sum(${aiMessages.tokenOutput}), 0)`
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where),
    app.db.select({
      bucket,
      input: sql<string>`coalesce(sum(${aiMessages.tokenInput}), 0)`,
      output: sql<string>`coalesce(sum(${aiMessages.tokenOutput}), 0)`
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where)
      .groupBy(({ bucket: grouped }) => grouped),
    app.db.select({
      scene: aiConversations.scene,
      answers: count(),
      input: sql<string>`coalesce(sum(${aiMessages.tokenInput}), 0)`,
      output: sql<string>`coalesce(sum(${aiMessages.tokenOutput}), 0)`
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where)
      .groupBy(aiConversations.scene),
    app.db.select({
      model: aiMessages.model,
      answers: count(),
      input: sql<string>`coalesce(sum(${aiMessages.tokenInput}), 0)`,
      output: sql<string>`coalesce(sum(${aiMessages.tokenOutput}), 0)`
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where)
      .groupBy(aiMessages.model)
  ]);

  const dailyRowsMapped = dailyRows.map((row) => ({
    date: row.bucket,
    tokensInput: toNumber(row.input),
    tokensOutput: toNumber(row.output)
  }));

  const today = buildDateSeries(1, now)[0] ?? "1970-01-01";
  let dates: string[];
  let dailyNote: string | null = null;
  if (days === 0) {
    const first = dailyRowsMapped.map((row) => row.date).sort()[0] ?? today;
    const span = enumerateDates(first, today);
    if (span.length > MAX_ALL_TIME_CHART_DAYS) {
      dates = span.slice(-MAX_ALL_TIME_CHART_DAYS);
      dailyNote = `按日趋势展示最近 ${MAX_ALL_TIME_CHART_DAYS} 天，合计仍为全部`;
    }
    else {
      dates = span;
    }
  }
  else {
    dates = buildDateSeries(days, now);
  }

  const byScene = sceneRows.map((row) => ({
    scene: row.scene,
    label: sceneLabel(row.scene),
    answers: toNumber(row.answers),
    tokensInput: toNumber(row.input),
    tokensOutput: toNumber(row.output)
  })).sort(compareBreakdown);

  const byModel = modelRows.map((row) => ({
    model: row.model,
    label: modelLabel(row.model),
    answers: toNumber(row.answers),
    tokensInput: toNumber(row.input),
    tokensOutput: toNumber(row.output)
  })).sort(compareBreakdown);

  const totalsRow = totalsRows[0];
  return {
    days,
    scope: usageScopeMeta(user),
    note: "仅统计主回答链路，不含内部辅助调用",
    dailyNote,
    totals: {
      answers: toNumber(totalsRow?.answers),
      tokensInput: toNumber(totalsRow?.input),
      tokensOutput: toNumber(totalsRow?.output)
    },
    daily: fillDailyTokens(dates, dailyRowsMapped),
    byScene,
    byModel
  };
}

function compareBreakdown(left: UsageBreakdown, right: UsageBreakdown): number {
  const tokenDelta = (right.tokensInput + right.tokensOutput) - (left.tokensInput + left.tokensOutput);
  if (tokenDelta !== 0) return tokenDelta;
  return right.answers - left.answers;
}

export async function getAiUsageSummary(app: FastifyInstance, user: ScopeUser, days: UsageDays, now = new Date()): Promise<AiUsageSummary> {
  if (days !== 0) return querySummary(app, user, days, now);

  const cacheKey = usageCacheKey(user);
  const cached = await app.redis.get(cacheKey).catch(() => null);
  if (cached) {
    try {
      const parsed: unknown = JSON.parse(cached);
      if (isCachedSummary(parsed)) return parsed;
    }
    catch {
      // 缓存损坏时重算
    }
  }

  const summary = await querySummary(app, user, days, now);
  await app.redis.set(cacheKey, JSON.stringify(summary), "EX", TOKEN_CACHE_TTL_SECONDS).catch(() => undefined);
  return summary;
}

export async function getAiUsageRecords(
  app: FastifyInstance,
  user: ScopeUser,
  days: UsageDays,
  skip: number,
  take: number,
  now = new Date()
): Promise<{ items: AiUsageRecord[]; total: number }> {
  const where = assistantUsageWhere(user, rangeStartOf(days, now));
  const [rows, totalRows] = await Promise.all([
    app.db.select({
      id: aiMessages.id,
      conversationId: aiMessages.conversationId,
      createdAt: aiMessages.createdAt,
      scene: aiConversations.scene,
      model: aiMessages.model,
      tokenInput: aiMessages.tokenInput,
      tokenOutput: aiMessages.tokenOutput,
      durationMs: aiMessages.durationMs
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where)
      .orderBy(desc(aiMessages.createdAt), desc(aiMessages.id))
      .offset(skip)
      .limit(take),
    app.db.select({ value: count() }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(where)
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      conversationId: row.conversationId,
      createdAt: row.createdAt,
      scene: row.scene,
      sceneLabel: sceneLabel(row.scene),
      model: row.model,
      modelLabel: modelLabel(row.model),
      tokenInput: toNumber(row.tokenInput),
      tokenOutput: toNumber(row.tokenOutput),
      durationMs: row.durationMs
    })),
    total: toNumber(totalRows[0]?.value)
  };
}
