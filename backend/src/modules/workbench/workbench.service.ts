import type { FastifyInstance } from "fastify";
import type { AnyColumn } from "drizzle-orm";
import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import {
  aiConversations,
  aiMessages,
  auditLogs,
  knowledgeSearchLogs,
  projects,
  reports,
  thermalCalcRecords,
  users
} from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AI_PERMISSIONS } from "../../shared/ai-permissions.js";
import { getAuditActionLabel, getAuditTargetTypeLabel } from "../../shared/audit-labels.js";
import { KNOWLEDGE_PERMISSIONS } from "../../shared/knowledge-permissions.js";
import { REPORT_PERMISSIONS } from "../../shared/report-permissions.js";
import { THERMAL_PERMISSIONS } from "../../shared/thermal-permissions.js";
import { getVisibleProjectStatistics, platformProjectScopeWhere } from "../projects/project.service.js";
import { reportTypeDisplayName } from "../reports/report-types.js";

/**
 * 工作台聚合服务。
 *
 * 口径约定（改动前必读）：
 * 1. **作用域单一口径**：项目 / 报告沿用 `platformProjectScopeWhere`（平台级账号全量，
 *    其余账号仅自己创建的范围）；AI 会话与 Token 按会话归属人 `aiConversations.userId`
 *    收窄（AI 域没有项目可见性概念，套项目口径会漏数据）；知识检索与热工计算沿用其
 *    列表页现状（本身不做范围收窄）。
 * 2. **无权限返回 null**，绝不因缺某个模块权限让整个 overview 失败。
 * 3. **null ≠ 0**：null 表示未提供（无权限或该分区失败），0 才是真实零。
 * 4. 所有展示文案由本服务翻译（报告类型 / 审计动作 / 目标类型 / 热工模式），前端不猜编码。
 */

/** 项目列表权限（仓库内无独立常量，与 projects.routes.ts 内联值一致） */
const PROJECT_LIST_PERMISSION = "system:project:list";
/** 审计监控权限（与 audit-log.routes.ts 内联值一致） */
const AUDIT_LIST_PERMISSION = "monitor:audit:list";

const DAY_MS = 86_400_000;
const TREND_TIMEZONE = "Asia/Shanghai";
const RECENT_ITEM_LIMIT = 15;
const TOKEN_CACHE_TTL_SECONDS = 60;

/** 平台级账号（= 平台项目管理不做收窄的账号） */
export function hasPermission(user: AuthUser, code: string): boolean {
  return user.role === "SUPER_ADMIN" || (user.permissionCodes ?? []).includes(code);
}

function isPlatformWide(user: AuthUser): boolean {
  return platformProjectScopeWhere(user) === undefined;
}

/**
 * 报告可见范围：报告本身没有可见性字段，沿用项目口径。
 * 平台级账号全量；其余账号 = 自己创建的报告 或 落在自己创建的项目下。
 * 用 exists 子查询而不是先把项目 ID 读进 Node 再拼 inArray（后者在项目量大时会打爆内存）。
 */
export function reportScopeWhere(user: AuthUser) {
  if (isPlatformWide(user)) return undefined;
  return sql`exists (
    select 1 from ${projects} p
    where p.id = ${reports.projectId}
      and p.deleted_at is null
      and p.created_by_id = ${user.id}
  )`;
}

/** AI 会话可见范围：按会话归属人，而不是项目创建人 */
function aiConversationScopeWhere(user: AuthUser) {
  return isPlatformWide(user) ? undefined : eq(aiConversations.userId, user.id);
}

/** 生成定长日期序列（末位为「今天」，按 Asia/Shanghai 判定），前端不需要补点 */
export function buildDateSeries(days: number, now: Date = new Date()): string[] {
  const todayInShanghai = new Intl.DateTimeFormat("en-CA", {
    timeZone: TREND_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
  const parts = todayInShanghai.split("-");
  const year = Number(parts[0] ?? "1970");
  const month = Number(parts[1] ?? "1");
  const day = Number(parts[2] ?? "1");
  const base = Date.UTC(year, month - 1, day);
  const series: string[] = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    series.push(new Date(base - index * DAY_MS).toISOString().slice(0, 10));
  }
  return series;
}

function shanghaiMidnight(dateText: string): Date {
  return new Date(`${dateText}T00:00:00+08:00`);
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dayBucket(column: AnyColumn): ReturnType<typeof sql<string>> {
  return sql<string>`to_char(${column} AT TIME ZONE ${TREND_TIMEZONE}, 'YYYY-MM-DD')`;
}

interface UnavailableBag {
  keys: string[];
}

async function optional<T>(
  app: FastifyInstance,
  key: string,
  bag: UnavailableBag,
  load: () => Promise<T>
): Promise<T | null> {
  try {
    return await load();
  }
  catch (cause) {
    bag.keys.push(key);
    app.log.warn({ err: cause, key }, "workbench section unavailable");
    return null;
  }
}

// ---------------------------------------------------------------- 文案映射

const REPORT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "草稿",
  QUEUED: "排队中",
  GENERATING: "生成中",
  READY: "已就绪",
  FAILED: "生成失败",
  CANCELLED: "已取消",
  PENDING_REVIEW: "待审核",
  APPROVED: "已通过",
  REJECTED: "已驳回"
};

const PROJECT_VISIBILITY_LABELS: Record<string, string> = {
  PUBLIC: "公开",
  PRIVATE: "私有",
  DEPARTMENT: "部门"
};

/** 与前端 utils/thermal-calc.ts 的 THERMAL_CALC_MODE_OPTIONS 保持一致（业务语言，不用算法术语） */
const THERMAL_MODE_LABELS: Record<string, string> = {
  REFERENCE_TABLE: "查表取值",
  EQUIVALENT: "整体计算",
  LAYERED: "逐层计算"
};

// ---------------------------------------------------------------- 首屏总览

interface WorkbenchActivity {
  id: string;
  kind: "PROJECT" | "REPORT" | "AUDIT";
  title: string;
  subtitle: string | null;
  actorName: string | null;
  createdAt: Date;
  route: string | null;
}

/**
 * Token 累计消耗。
 * 口径：`ai_messages.role = 'ASSISTANT'` 的 `token_input + token_output` 求和。
 * 注意 `reasoning_tokens` 是 `token_output` 的子集，不能重复相加。
 * 已知下界：仅主回答 / 重新生成 / 报告草稿三条链路会写 token，内部语义解析调用不落库，
 * 因此该数字是真实消耗的下界，界面需标注「仅统计主回答链路」。
 * 性能：`ai_messages` 无 `created_at` 索引，这里是全表 SUM，用 60s Redis 缓存兜住；
 * 消息表上万行后应补 `(created_at) WHERE role = 'ASSISTANT'` 部分索引。
 */
async function getTokenTotals(app: FastifyInstance, user: AuthUser) {
  const platformWide = isPlatformWide(user);
  const cacheKey = `workbench:token:total:v1:${platformWide ? "platform" : `user:${user.id}`}`;

  const cached = await app.redis.get(cacheKey).catch(() => null);
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as { input: number, output: number };
      return { input: toNumber(parsed.input), output: toNumber(parsed.output) };
    }
    catch {
      // 缓存损坏：忽略并重算
    }
  }

  const [row] = await app.db.select({
    input: sql<string>`coalesce(sum(${aiMessages.tokenInput}), 0)`,
    output: sql<string>`coalesce(sum(${aiMessages.tokenOutput}), 0)`
  }).from(aiMessages)
    .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
    .where(and(
      eq(aiMessages.role, "ASSISTANT"),
      isNull(aiConversations.deletedAt),
      aiConversationScopeWhere(user)
    ));

  const totals = { input: toNumber(row?.input), output: toNumber(row?.output) };
  await app.redis.set(cacheKey, JSON.stringify(totals), "EX", TOKEN_CACHE_TTL_SECONDS).catch(() => undefined);
  return totals;
}

async function loadRecentActivities(app: FastifyInstance, user: AuthUser): Promise<WorkbenchActivity[] | null> {
  const bag: UnavailableBag = { keys: [] };
  const canProject = hasPermission(user, PROJECT_LIST_PERMISSION);
  const canReport = hasPermission(user, REPORT_PERMISSIONS.GENERATE);
  const canAudit = hasPermission(user, AUDIT_LIST_PERMISSION);

  if (!canProject && !canReport && !canAudit) {
    return null;
  }

  const [projectRows, reportRows, auditRows] = await Promise.all([
    canProject
      ? optional(app, "recent.projects", bag, () => app.db.select({
        id: projects.id,
        name: projects.name,
        visibility: projects.visibility,
        region: projects.region,
        updatedAt: projects.updatedAt
      }).from(projects)
        .where(and(isNull(projects.deletedAt), platformProjectScopeWhere(user)))
        .orderBy(desc(projects.updatedAt))
        .limit(RECENT_ITEM_LIMIT))
      : Promise.resolve(null),

    canReport
      ? optional(app, "recent.reports", bag, () => app.db.select({
        id: reports.id,
        projectName: projects.name,
        reportType: reports.reportType,
        status: reports.status,
        updatedAt: reports.updatedAt
      }).from(reports)
        .leftJoin(projects, eq(projects.id, reports.projectId))
        .where(and(isNull(reports.deletedAt), reportScopeWhere(user)))
        .orderBy(desc(reports.updatedAt))
        .limit(RECENT_ITEM_LIMIT))
      : Promise.resolve(null),

    canAudit
      ? optional(app, "recent.activities", bag, () => app.db.select({
        id: auditLogs.id,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        actorName: users.displayName,
        createdAt: auditLogs.createdAt
      }).from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorUserId))
        // 非平台级账号只看自己的操作：项目维度的审计会混入他人动作，与「我的范围」不一致
        .where(isPlatformWide(user) ? undefined : eq(auditLogs.actorUserId, user.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(RECENT_ITEM_LIMIT))
      : Promise.resolve(null)
  ]);

  const items: WorkbenchActivity[] = [];

  for (const row of projectRows ?? []) {
    items.push({
      id: row.id,
      kind: "PROJECT",
      title: row.name,
      subtitle: `${row.region?.trim() || "未填写地区"} · ${PROJECT_VISIBILITY_LABELS[row.visibility] ?? row.visibility}`,
      actorName: null,
      createdAt: row.updatedAt,
      route: `/projects/${row.id}`
    });
  }

  for (const row of reportRows ?? []) {
    items.push({
      id: row.id,
      kind: "REPORT",
      title: row.projectName?.trim() || "未关联项目",
      subtitle: `${reportTypeDisplayName(row.reportType)} · ${REPORT_STATUS_LABELS[row.status] ?? row.status}`,
      actorName: null,
      createdAt: row.updatedAt,
      route: `/reports/${row.id}`
    });
  }

  for (const row of auditRows ?? []) {
    const actionLabel = getAuditActionLabel(row.action);
    const targetLabel = getAuditTargetTypeLabel(row.targetType);
    items.push({
      id: row.id,
      kind: "AUDIT",
      title: actionLabel,
      subtitle: targetLabel,
      actorName: row.actorName ?? null,
      createdAt: row.createdAt,
      route: null
    });
  }

  return items
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, RECENT_ITEM_LIMIT);
}

/**
 * 工作台首屏：四张指标（AI 对话 / 项目 / Token / 报告）+ 统一动态时间轴。
 * 各分区独立容错，失败只记 unavailable，不影响其它分区。
 */
export async function getWorkbenchOverview(app: FastifyInstance, user: AuthUser) {
  const bag: UnavailableBag = { keys: [] };
  const platformWide = isPlatformWide(user);

  const canAi = hasPermission(user, AI_PERMISSIONS.CONVERSATION_LIST);
  const canProject = hasPermission(user, PROJECT_LIST_PERMISSION);
  const canReport = hasPermission(user, REPORT_PERMISSIONS.GENERATE);
  const since7d = new Date(Date.now() - 7 * DAY_MS);

  const [aiMetric, projectMetric, reportMetric, recentItems] = await Promise.all([
    canAi
      ? optional(app, "metrics.ai", bag, async () => {
        const scope = aiConversationScopeWhere(user);
        const [[totalRow], [recentRow], tokens] = await Promise.all([
          app.db.select({ value: count() }).from(aiConversations)
            .where(and(isNull(aiConversations.deletedAt), scope)),
          app.db.select({ value: count() }).from(aiConversations)
            .where(and(isNull(aiConversations.deletedAt), gte(aiConversations.createdAt, since7d), scope)),
          getTokenTotals(app, user)
        ]);
        return {
          conversations: toNumber(totalRow?.value),
          conversations7d: toNumber(recentRow?.value),
          tokensInput: tokens.input,
          tokensOutput: tokens.output
        };
      })
      : Promise.resolve(null),

    canProject
      ? optional(app, "metrics.projects", bag, () => getVisibleProjectStatistics({ db: app.db, user }))
      : Promise.resolve(null),

    canReport
      ? optional(app, "metrics.reports", bag, async () => {
        const rows = await app.db.select({ status: reports.status, value: count() })
          .from(reports)
          .where(and(isNull(reports.deletedAt), reportScopeWhere(user)))
          .groupBy(reports.status);
        const distribution = new Map(rows.map(row => [row.status, toNumber(row.value)]));
        return {
          total: [...distribution.values()].reduce((sum, value) => sum + value, 0),
          pendingReview: distribution.get("PENDING_REVIEW") ?? 0,
          failed: distribution.get("FAILED") ?? 0
        };
      })
      : Promise.resolve(null),

    loadRecentActivities(app, user)
  ]);

  return {
    generatedAt: new Date(),
    scope: {
      mode: platformWide ? "PLATFORM" as const : "SELF" as const,
      label: platformWide ? "全平台数据" : "仅我的可见范围"
    },
    permissions: user.role === "SUPER_ADMIN" ? ["*"] : [...(user.permissionCodes ?? [])],
    metrics: {
      ai: aiMetric,
      projects: projectMetric,
      reports: reportMetric
    },
    recent: { items: recentItems },
    unavailable: bag.keys
  };
}

// ---------------------------------------------------------------- 洞察（三块图表）

/**
 * AI 使用趋势：会话新增（`ai_conversations.created_at`）与 AI 回答数（`ai_messages.created_at`，
 * `role = 'ASSISTANT'`）按天分桶。两者都受会话归属范围限制。
 */
async function getAiUsage(app: FastifyInstance, user: AuthUser, dates: string[], rangeStart: Date) {
  const scope = aiConversationScopeWhere(user);
  const conversationBucket = dayBucket(aiConversations.createdAt).as("bucket");
  const answerBucket = dayBucket(aiMessages.createdAt).as("bucket");

  const [conversationRows, answerRows] = await Promise.all([
    app.db.select({ bucket: conversationBucket, value: count() }).from(aiConversations)
      .where(and(isNull(aiConversations.deletedAt), gte(aiConversations.createdAt, rangeStart), scope))
      .groupBy(({ bucket }) => bucket),
    app.db.select({ bucket: answerBucket, value: count() }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(and(
        eq(aiMessages.role, "ASSISTANT"),
        gte(aiMessages.createdAt, rangeStart),
        isNull(aiConversations.deletedAt),
        scope
      ))
      .groupBy(({ bucket }) => bucket)
  ]);

  const conversationMap = new Map(conversationRows.map(row => [row.bucket, toNumber(row.value)]));
  const answerMap = new Map(answerRows.map(row => [row.bucket, toNumber(row.value)]));

  const items = dates.map(date => ({
    date,
    conversations: conversationMap.get(date) ?? 0,
    answers: answerMap.get(date) ?? 0
  }));

  return {
    items,
    totals: {
      conversations: items.reduce((sum, item) => sum + item.conversations, 0),
      answers: items.reduce((sum, item) => sum + item.answers, 0)
    }
  };
}

/** 知识检索热度：近 N 天 Top 查询 + 零结果率 */
async function getSearchHeat(app: FastifyInstance, rangeStart: Date) {
  const [totalRow] = await app.db.select({
    total: count(),
    zero: sql<string>`count(*) filter (where ${knowledgeSearchLogs.resultCount} = 0)`
  }).from(knowledgeSearchLogs)
    .where(gte(knowledgeSearchLogs.searchedAt, rangeStart));

  const topRows = await app.db.select({
    query: knowledgeSearchLogs.normalizedQuery,
    value: count()
  }).from(knowledgeSearchLogs)
    .where(and(
      gte(knowledgeSearchLogs.searchedAt, rangeStart),
      sql`length(trim(${knowledgeSearchLogs.normalizedQuery})) > 0`
    ))
    .groupBy(knowledgeSearchLogs.normalizedQuery)
    .orderBy(desc(count()))
    .limit(8);

  const total = toNumber(totalRow?.total);
  const zero = toNumber(totalRow?.zero);

  return {
    total,
    zeroResultRate: total > 0 ? zero / total : 0,
    top: topRows.map(row => ({ query: row.query, count: toNumber(row.value) }))
  };
}

/** 热工计算分布：按计算模式分组 + 合规率（compliant 只对可判定记录计算） */
async function getThermalDistribution(app: FastifyInstance) {
  const [modeRows, [agg]] = await Promise.all([
    app.db.select({ mode: thermalCalcRecords.mode, value: count() })
      .from(thermalCalcRecords)
      .groupBy(thermalCalcRecords.mode),
    app.db.select({
      total: count(),
      decided: sql<string>`count(*) filter (where ${thermalCalcRecords.resultJson}->>'compliant' in ('true', 'false'))`,
      compliant: sql<string>`count(*) filter (where ${thermalCalcRecords.resultJson}->>'compliant' = 'true')`
    }).from(thermalCalcRecords)
  ]);

  const total = toNumber(agg?.total);
  const decided = toNumber(agg?.decided);
  const compliant = toNumber(agg?.compliant);

  return {
    total,
    compliantRate: decided > 0 ? compliant / decided : null,
    byMode: modeRows
      .map(row => ({
        mode: row.mode,
        label: THERMAL_MODE_LABELS[row.mode] ?? row.mode,
        count: toNumber(row.value)
      }))
      .sort((a, b) => b.count - a.count)
  };
}

/** 工作台洞察：三个图表分区，各自独立容错与鉴权 */
export async function getWorkbenchInsights(app: FastifyInstance, user: AuthUser, days: 7 | 30) {
  const bag: UnavailableBag = { keys: [] };
  const dates = buildDateSeries(days);
  const firstDate = dates[0] ?? new Date().toISOString().slice(0, 10);
  const rangeStart = shanghaiMidnight(firstDate);

  const canAi = hasPermission(user, AI_PERMISSIONS.CONVERSATION_LIST);
  const canSearchLog = hasPermission(user, KNOWLEDGE_PERMISSIONS.SEARCH_LOG_LIST);
  const canThermal = hasPermission(user, THERMAL_PERMISSIONS.LIST);

  const [aiUsage, searchHeat, thermal] = await Promise.all([
    canAi ? optional(app, "insights.aiUsage", bag, () => getAiUsage(app, user, dates, rangeStart)) : Promise.resolve(null),
    canSearchLog ? optional(app, "insights.searchHeat", bag, () => getSearchHeat(app, rangeStart)) : Promise.resolve(null),
    canThermal ? optional(app, "insights.thermal", bag, () => getThermalDistribution(app)) : Promise.resolve(null)
  ]);

  return {
    days,
    aiUsage,
    searchHeat,
    thermal,
    unavailable: bag.keys
  };
}
