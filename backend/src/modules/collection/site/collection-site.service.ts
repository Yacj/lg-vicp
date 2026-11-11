/**
 * 网站采集 B 端服务：在既有 collection_sources / collection_tasks / collection_runs / collection_records
 * 上做薄适配层（kind=SITE），不另建任务系统。
 * 采集成功只代表「未审核外部来源」入库，不等于发布或正式标准审核通过。
 */
import type { FastifyRequest } from "fastify";
import { and, count, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import {
  collectionRecords,
  collectionRuns,
  collectionSources,
  collectionTasks,
  users,
  type CollectionSource,
  type CollectionSiteLimits
} from "../../../db/schema.js";
import type { AppQueues } from "../../../queues/queues.js";
import type { AuthUser } from "../../../shared/auth-user.js";
import { CollectionError } from "../../../shared/collection-errors.js";
import { AUDIT_ACTIONS } from "../../../shared/constants.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import { getPagination } from "../../../shared/pagination.js";
import { writeAuditLog } from "../../audit-logs/audit-log.service.js";
import { assertAllowedUrl, resolveTarget } from "./collection-net-guard.js";
import { readStoredAiSummary } from "./collection-site.ai-summary.js";
import { resolveStatsRange } from "./collection-site.stats.js";
import { clampSiteLimits } from "./collection-site.crawler.js";
import { parseCollectionSkill } from "./collection-skill.js";

export interface SiteCollectionDeps {
  db: Database;
  queues: Pick<AppQueues, "collectionFetch">;
}

const INFLIGHT = ["PENDING", "RUNNING"] as const;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export type SiteTaskDto = {
  id: string;
  name: string;
  sourceUrl: string;
  remark: string | null;
  skillMarkdown: string;
  enabled: boolean;
  /** 采集频率：MANUAL 只能手动触发 */
  frequency: "MANUAL" | "DAILY" | "WEEKLY";
  /** 下次自动采集时间（按频率与上次运行推导，仅手动为 null） */
  nextRunAt: string | null;
  aiQueryEnabled: boolean;
  /** 是否用模型生成摘要与关键词命中信息 */
  aiSummaryEnabled: boolean;
  visibility: "PRIVATE" | "B_ADMIN" | "AUTHENTICATED";
  limits: CollectionSiteLimits;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  lastCollectedAt: string | null;
  lastRunAt: string | null;
};

export type SiteRunDto = {
  id: string;
  taskId: string | null;
  sourceId: string | null;
  status: "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED" | "CANCELLED";
  currentUrl: string | null;
  discoveredCount: number;
  processedCount: number;
  successCount: number;
  failedCount: number;
  duplicateCount: number;
  errorMessage: string | null;
  cancelRequestedAt: string | null;
  retryOfRunId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

const SITE_FREQUENCY_INTERVAL_MS = {
  DAILY: 24 * 60 * 60 * 1000,
  WEEKLY: 7 * 24 * 60 * 60 * 1000
} as const;

/** 下次自动采集时间：仅手动返回 null；从未跑过则从创建时间起算 */
export function nextSiteRunAt(input: {
  frequency: "MANUAL" | "DAILY" | "WEEKLY";
  lastRunAt: Date | string | null | undefined;
  createdAt: Date | string | null | undefined;
}): string | null {
  if (input.frequency === "MANUAL") return null;
  const interval = SITE_FREQUENCY_INTERVAL_MS[input.frequency];
  const base = input.lastRunAt ?? input.createdAt;
  const baseTime = base ? new Date(base).getTime() : Date.now();
  return new Date(baseTime + interval).toISOString();
}

function toSiteTaskDto(row: CollectionSource & { createdByName?: string | null }): SiteTaskDto {
  return {
    id: row.id,
    name: row.name,
    sourceUrl: row.sourceUrl,
    remark: row.remark,
    skillMarkdown: row.skillMarkdown ?? "",
    enabled: row.enabled,
    frequency: row.frequency,
    nextRunAt: nextSiteRunAt({
      frequency: row.frequency,
      lastRunAt: row.lastRunAt,
      createdAt: row.createdAt
    }),
    aiQueryEnabled: row.aiQueryEnabled,
    aiSummaryEnabled: row.aiSummaryEnabled,
    visibility: row.visibility,
    limits: clampSiteLimits(row.limitsJson),
    createdById: row.createdById,
    createdByName: row.createdByName ?? null,
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
    lastCollectedAt: toIso(row.lastCollectedAt),
    lastRunAt: toIso(row.lastRunAt)
  };
}

export function toSiteRunDto(row: typeof collectionRuns.$inferSelect): SiteRunDto {
  return {
    id: row.id,
    taskId: row.taskId,
    sourceId: row.sourceId,
    status: row.status,
    currentUrl: row.currentUrl,
    discoveredCount: row.discoveredCount,
    processedCount: row.processedCount,
    successCount: row.successCount,
    failedCount: row.failedCount,
    duplicateCount: row.duplicateCount,
    errorMessage: row.errorMessage,
    cancelRequestedAt: toIso(row.cancelRequestedAt),
    retryOfRunId: row.retryOfRunId,
    startedAt: toIso(row.startedAt),
    finishedAt: toIso(row.finishedAt)
  };
}

export type SiteRecordDto = {
  id: string;
  taskId: string | null;
  runId: string | null;
  title: string;
  url: string;
  publishedAt: string | null;
  collectedAt: string;
  summary: string | null;
  contentHash: string | null;
  version: number;
  runStatus: "SUCCESS" | "FAILED";
  failureReason: string | null;
  reviewStatus: "UNREVIEWED" | "REVIEWED" | "REJECTED";
  visibility: "PRIVATE" | "B_ADMIN" | "AUTHENTICATED";
  httpStatus: number | null;
  /** 命中的过滤词 + 标注词；没有命中时为空数组 */
  keywords: string[];
  /** 数据源名称，避免前端拿 taskId 反查 */
  taskName: string | null;
};

export function toSiteRecordDto(
  row: typeof collectionRecords.$inferSelect,
  taskName: string | null = null
): SiteRecordDto {
  return {
    id: row.id,
    taskId: row.taskId,
    runId: row.runId,
    title: row.title,
    url: row.url,
    publishedAt: toIso(row.publishedAt),
    collectedAt: toIso(row.collectedAt)!,
    summary: row.summary,
    contentHash: row.contentHash,
    version: row.version,
    runStatus: row.runStatus,
    failureReason: row.failureReason,
    reviewStatus: row.reviewStatus,
    visibility: row.visibility,
    httpStatus: row.httpStatus,
    keywords: row.keywordsJson ?? [],
    taskName
  };
}

function hasPermission(user: AuthUser, code: string): boolean {
  return user.role === "SUPER_ADMIN" || (user.permissionCodes ?? []).includes(code);
}

/** B 端读取：有权限码 +（超管 / 创建人 / 非私有配置） */
export function assertCanReadSiteTask(user: AuthUser, source: CollectionSource): void {
  if (user.role === "SUPER_ADMIN") return;
  const permitted = hasPermission(user, "system:collection:list") || hasPermission(user, "system:collection:task:view");
  if (!permitted) throw new ForbiddenError("当前账号没有采集管理权限");
  if (source.createdById !== user.id && source.visibility === "PRIVATE") {
    throw new ForbiddenError("该采集任务为私有配置，仅创建人可查看");
  }
}

/** B 端写入/执行：有权限码 +（超管 / 创建人） */
export function assertCanOperateSiteTask(user: AuthUser, source: CollectionSource, permissionCode: string): void {
  if (user.role === "SUPER_ADMIN") return;
  if (!hasPermission(user, permissionCode)) throw new ForbiddenError("当前账号没有该采集操作权限");
  if (source.createdById !== user.id) {
    throw new ForbiddenError("仅创建人可修改或执行该采集任务");
  }
}

export function assertCanConfigureAi(user: AuthUser): void {
  if (!hasPermission(user, "system:collection:auto:update")) {
    throw new ForbiddenError("当前账号无权配置采集数据的 AI 查询范围");
  }
}

const latestTaskStatusSql = sql`(
  select ct.status from collection_tasks ct
  where ct.source_id = ${collectionSources.id}
  order by ct.created_at desc
  limit 1
)`;

async function latestTasksBySource(db: Database, sourceIds: string[]) {
  if (sourceIds.length === 0) return new Map<string, typeof collectionTasks.$inferSelect>();
  const rows = await db.select().from(collectionTasks)
    .where(inArray(collectionTasks.sourceId, sourceIds))
    .orderBy(desc(collectionTasks.createdAt));
  const map = new Map<string, typeof collectionTasks.$inferSelect>();
  for (const row of rows) {
    if (!row.sourceId) continue;
    if (!map.has(row.sourceId)) map.set(row.sourceId, row);
  }
  return map;
}

async function runsForTasks(db: Database, taskIds: string[]) {
  if (taskIds.length === 0) return new Map<string, typeof collectionRuns.$inferSelect>();
  const rows = await db.select().from(collectionRuns)
    .where(inArray(collectionRuns.taskId, taskIds))
    .orderBy(desc(collectionRuns.startedAt));
  const map = new Map<string, typeof collectionRuns.$inferSelect>();
  for (const row of rows) {
    if (!row.taskId) continue;
    if (!map.has(row.taskId)) map.set(row.taskId, row);
  }
  return map;
}

export async function listSiteTasks(
  deps: SiteCollectionDeps,
  user: AuthUser,
  query: { page: number; pageSize: number; keyword?: string; status?: string }
) {
  if (!hasPermission(user, "system:collection:list")) throw new ForbiddenError("当前账号没有采集管理权限");
  const { skip, take } = getPagination(query.page, query.pageSize);
  const conditions = [
    eq(collectionSources.kind, "SITE"),
    query.keyword
      ? or(ilike(collectionSources.name, `%${query.keyword}%`), ilike(collectionSources.sourceUrl, `%${query.keyword}%`))
      : undefined,
    query.status ? sql`${latestTaskStatusSql} = ${query.status}` : undefined,
    // 私有配置仅创建人可见；超管不受限
    user.role === "SUPER_ADMIN"
      ? undefined
      : sql`(${collectionSources.visibility} <> 'PRIVATE' or ${collectionSources.createdById} = ${user.id})`
  ].filter(Boolean);
  const where = and(...conditions as never[]);
  const [rows, totalRow] = await Promise.all([
    deps.db.select({
      source: collectionSources,
      createdByName: users.displayName
    }).from(collectionSources)
      .leftJoin(users, eq(users.id, collectionSources.createdById))
      .where(where)
      .orderBy(desc(collectionSources.updatedAt))
      .offset(skip)
      .limit(take),
    deps.db.select({ value: count() }).from(collectionSources).where(where)
  ]);

  const sourceIds = rows.map((row) => row.source.id);
  const latestTasks = await latestTasksBySource(deps.db, sourceIds);
  const runs = await runsForTasks(deps.db, [...latestTasks.values()].map((row) => row.id));
  const recordCounts = sourceIds.length === 0
    ? new Map<string, number>()
    : new Map((await deps.db.select({ sourceId: collectionRecords.sourceId, value: count() })
      .from(collectionRecords)
      .where(inArray(collectionRecords.sourceId, sourceIds))
      .groupBy(collectionRecords.sourceId))
      .map((row) => [row.sourceId ?? "", Number(row.value)]));

  return {
    items: rows.map((row) => {
      const task = latestTasks.get(row.source.id) ?? null;
      const run = task ? runs.get(task.id) ?? null : null;
      return {
        ...toSiteTaskDto({ ...row.source, createdByName: row.createdByName }),
        latestTaskId: task?.id ?? null,
        latestTaskStatus: task?.status ?? null,
        latestRun: run ? toSiteRunDto(run) : null,
        startedAt: toIso(task?.startedAt),
        finishedAt: toIso(task?.finishedAt),
        recordTotal: recordCounts.get(row.source.id) ?? 0
      };
    }),
    total: Number(totalRow[0]?.value ?? 0),
    page: query.page,
    pageSize: query.pageSize
  };
}

export async function getSiteTask(deps: SiteCollectionDeps, user: AuthUser, id: string) {
  const [source] = await deps.db.select().from(collectionSources)
    .where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanReadSiteTask(user, source);

  const tasks = await deps.db.select().from(collectionTasks)
    .where(eq(collectionTasks.sourceId, id))
    .orderBy(desc(collectionTasks.createdAt))
    .limit(10);
  const runs = await deps.db.select().from(collectionRuns)
    .where(eq(collectionRuns.sourceId, id))
    .orderBy(desc(collectionRuns.startedAt))
    .limit(10);
  const [totalRow] = await deps.db.select({ value: count() }).from(collectionRecords)
    .where(eq(collectionRecords.sourceId, id));
  const skill = parseCollectionSkill(source.skillMarkdown ?? "");
  const latestRun = runs[0] ?? null;

  return {
    task: toSiteTaskDto(source),
    latestRun: latestRun ? toSiteRunDto(latestRun) : null,
    runs: runs.map(toSiteRunDto),
    history: tasks.map((task) => ({
      id: task.id,
      status: task.status,
      startedAt: toIso(task.startedAt),
      finishedAt: toIso(task.finishedAt),
      errorMessage: task.errorMessage,
      resultMeta: task.resultMeta
    })),
    recordTotal: Number(totalRow?.value ?? 0),
    skill: {
      keywords: skill.keywords,
      includePatterns: skill.includePatterns,
      ignorePatterns: skill.ignorePatterns,
      fields: skill.fields,
      labelKeywords: skill.labelKeywords,
      paginationTemplate: skill.paginationTemplate,
      maxListPages: skill.maxListPages,
      contentHint: skill.contentHint,
      warnings: skill.warnings
    }
  };
}

async function assertUrlUsable(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = assertAllowedUrl(rawUrl);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "COLLECTION_URL_SCHEME") throw new CollectionError("COLLECTION_URL_SCHEME");
    if (code === "COLLECTION_URL_PORT") throw new CollectionError("COLLECTION_URL_PORT");
    throw new CollectionError("COLLECTION_URL_INVALID", error instanceof Error ? error.message : undefined);
  }
  try {
    await resolveTarget(url);
  } catch (error) {
    if (error instanceof Error && "code" in error && (error as { code?: string }).code === "COLLECTION_URL_PRIVATE") {
      throw new CollectionError("COLLECTION_URL_PRIVATE", "网址解析到内网或保留地址，已拒绝");
    }
    // DNS 暂时不可用不阻断配置保存，执行时仍会再次校验
  }
}


/** URL 判重口径：忽略协议大小写差异以外的细节，只比主机 + 路径 + 查询（去 hash、去尾斜杠） */
export function normalizeSourceUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.slice(0, -1);
    }
    const sorted = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    url.search = "";
    for (const [key, value] of sorted) url.searchParams.append(key, value);
    return url.toString();
  } catch {
    return raw.trim();
  }
}

/** 同一站点不允许重复建数据源：否则两套规则会重复采集同一批公告 */
async function assertNoDuplicateSourceUrl(
  deps: SiteCollectionDeps,
  rawUrl: string,
  excludeId?: string
): Promise<void> {
  const target = normalizeSourceUrl(rawUrl);
  const rows = await deps.db
    .select({ id: collectionSources.id, name: collectionSources.name, sourceUrl: collectionSources.sourceUrl })
    .from(collectionSources)
    .where(eq(collectionSources.kind, "SITE"));
  const hit = rows.find((row) => row.id !== excludeId && normalizeSourceUrl(row.sourceUrl) === target);
  if (hit) {
    throw new CollectionError(
      "COLLECTION_SOURCE_DUPLICATE",
      `该网站地址已被「${hit.name}」使用，请直接编辑该数据源`
    );
  }
}

export async function createSiteTask(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  input: {
    name: string;
    sourceUrl: string;
    skillMarkdown: string;
    remark?: string;
    frequency?: "MANUAL" | "DAILY" | "WEEKLY";
    aiQueryEnabled?: boolean;
    aiSummaryEnabled?: boolean;
    visibility?: "PRIVATE" | "B_ADMIN" | "AUTHENTICATED";
    enabled?: boolean;
    limits?: Partial<CollectionSiteLimits>;
  }
) {
  await assertUrlUsable(input.sourceUrl);
  await assertNoDuplicateSourceUrl(deps, input.sourceUrl);
  const [created] = await deps.db.insert(collectionSources).values({
    name: input.name,
    sourceUrl: input.sourceUrl,
    mode: "AUTO",
    kind: "SITE",
    enabled: input.enabled ?? true,
    frequency: input.frequency ?? "MANUAL",
    skillMarkdown: input.skillMarkdown,
    remark: input.remark ?? null,
    aiQueryEnabled: input.aiQueryEnabled ?? false,
    aiSummaryEnabled: input.aiSummaryEnabled ?? false,
    visibility: input.visibility ?? "PRIVATE",
    limitsJson: clampSiteLimits(input.limits),
    createdById: actor.id
  }).returning();
  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_SITE_TASK_CREATED,
    targetType: "collection_source",
    targetId: created!.id,
    afterJson: {
      name: created!.name,
      sourceUrl: created!.sourceUrl,
      visibility: created!.visibility,
      aiQueryEnabled: created!.aiQueryEnabled
    }
  });
  return toSiteTaskDto(created!);
}

export async function updateSiteTask(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: {
    name?: string;
    sourceUrl?: string;
    skillMarkdown?: string;
    remark?: string | null;
    enabled?: boolean;
    frequency?: "MANUAL" | "DAILY" | "WEEKLY";
    aiSummaryEnabled?: boolean;
    limits?: Partial<CollectionSiteLimits>;
  }
) {
  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanOperateSiteTask(actor, source, "system:collection:auto:update");
  if (input.sourceUrl && input.sourceUrl !== source.sourceUrl) {
    await assertUrlUsable(input.sourceUrl);
    await assertNoDuplicateSourceUrl(deps, input.sourceUrl, id);
  }
  const [updated] = await deps.db.update(collectionSources).set({
    name: input.name ?? source.name,
    sourceUrl: input.sourceUrl ?? source.sourceUrl,
    skillMarkdown: input.skillMarkdown === undefined ? source.skillMarkdown : input.skillMarkdown,
    remark: input.remark === undefined ? source.remark : input.remark,
    enabled: input.enabled ?? source.enabled,
    frequency: input.frequency ?? source.frequency,
    aiSummaryEnabled: input.aiSummaryEnabled ?? source.aiSummaryEnabled,
    limitsJson: input.limits ? clampSiteLimits(input.limits) : source.limitsJson,
    updatedAt: new Date()
  }).where(eq(collectionSources.id, id)).returning();
  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_SITE_TASK_UPDATED,
    targetType: "collection_source",
    targetId: id,
    beforeJson: { name: source.name, sourceUrl: source.sourceUrl, enabled: source.enabled },
    afterJson: { name: updated!.name, sourceUrl: updated!.sourceUrl, enabled: updated!.enabled }
  });
  return toSiteTaskDto(updated!);
}

/** 允许 AI 查询 + 可见范围：只有显式开启后 C 端才可能检索到 */
export async function updateSiteAiSettings(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: { aiQueryEnabled: boolean; visibility: "PRIVATE" | "B_ADMIN" | "AUTHENTICATED" }
) {
  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanOperateSiteTask(actor, source, "system:collection:auto:update");
  assertCanConfigureAi(actor);
  const [updated] = await deps.db.update(collectionSources).set({
    aiQueryEnabled: input.aiQueryEnabled,
    visibility: input.visibility,
    updatedAt: new Date()
  }).where(eq(collectionSources.id, id)).returning();
  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_SITE_TASK_AI_SETTINGS,
    targetType: "collection_source",
    targetId: id,
    beforeJson: { aiQueryEnabled: source.aiQueryEnabled, visibility: source.visibility },
    afterJson: { aiQueryEnabled: updated!.aiQueryEnabled, visibility: updated!.visibility }
  });
  return toSiteTaskDto(updated!);
}

async function assertNoInflight(deps: SiteCollectionDeps, sourceId: string) {
  const [row] = await deps.db.select({ id: collectionTasks.id }).from(collectionTasks).where(and(
    eq(collectionTasks.sourceId, sourceId),
    inArray(collectionTasks.status, [...INFLIGHT])
  )).limit(1);
  if (row) throw new CollectionError("COLLECTION_INFLIGHT", "该采集任务已有排队或进行中的运行，请等待结束或先取消");
}

async function createTaskAndRun(
  deps: SiteCollectionDeps,
  source: CollectionSource,
  actorId: string | null,
  options: { retryOfRunId?: string | null } = {}
) {
  const limits = clampSiteLimits(source.limitsJson);
  const [task] = await deps.db.insert(collectionTasks).values({
    sourceId: source.id,
    name: source.name,
    sourceUrl: source.sourceUrl,
    mode: "MANUAL",
    status: "PENDING",
    createdById: actorId
  }).returning();
  const [run] = await deps.db.insert(collectionRuns).values({
    sourceId: source.id,
    taskId: task!.id,
    runType: "COLLECTION",
    status: "RUNNING",
    currentStep: 0,
    maxSteps: limits.maxPages * 4,
    maxPages: limits.maxPages,
    limitsJson: limits,
    retryOfRunId: options.retryOfRunId ?? null,
    createdById: actorId,
    startedAt: new Date()
  }).returning();
  await deps.queues.collectionFetch.add(
    "site_run",
    { taskId: task!.id, runId: run!.id, sourceId: source.id },
    { jobId: `collection-site-${run!.id}` }
  );
  return { task: task!, run: run! };
}

export async function startSiteRun(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  id: string
) {
  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanOperateSiteTask(actor, source, "system:collection:manual:create");
  if (!source.enabled) throw new CollectionError("COLLECTION_DISABLED", "该采集任务已停用，请先启用");
  await assertNoInflight(deps, id);
  const created = await createTaskAndRun(deps, source, actor.id);
  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_TASK_CREATED,
    targetType: "collection_task",
    targetId: created.task.id,
    afterJson: { sourceId: source.id, runId: created.run.id, mode: "SITE_MANUAL" }
  });
  return { taskId: created.task.id, runId: created.run.id, run: toSiteRunDto(created.run) };
}

export async function cancelSiteRun(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  runId: string
) {
  const [run] = await deps.db.select().from(collectionRuns).where(eq(collectionRuns.id, runId)).limit(1);
  if (!run) throw new NotFoundError("运行记录不存在");
  const [source] = run.sourceId
    ? await deps.db.select().from(collectionSources).where(eq(collectionSources.id, run.sourceId)).limit(1)
    : [null];
  if (source) assertCanOperateSiteTask(actor, source, "system:collection:manual:create");
  if (run.status !== "RUNNING") throw new CollectionError("COLLECTION_RUN_NOT_RUNNING", "该运行已结束，无法取消");
  const now = new Date();
  await deps.db.update(collectionRuns).set({ cancelRequestedAt: now, updatedAt: now }).where(eq(collectionRuns.id, runId));
  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_RUN_CANCELLED,
    targetType: "collection_run",
    targetId: runId,
    afterJson: { cancelRequestedAt: now.toISOString() }
  });
  return { runId, cancelRequested: true };
}

export async function retrySiteRun(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  runId: string
) {
  const [run] = await deps.db.select().from(collectionRuns).where(eq(collectionRuns.id, runId)).limit(1);
  if (!run) throw new NotFoundError("运行记录不存在");
  if (run.status === "RUNNING") throw new CollectionError("COLLECTION_RUN_RUNNING", "该运行仍在进行，不能重试");
  const [source] = run.sourceId
    ? await deps.db.select().from(collectionSources).where(eq(collectionSources.id, run.sourceId)).limit(1)
    : [null];
  if (!source) throw new NotFoundError("采集任务不存在");
  assertCanOperateSiteTask(actor, source, "system:collection:manual:create");
  await assertNoInflight(deps, source.id);
  const created = await createTaskAndRun(deps, source, actor.id, { retryOfRunId: runId });
  return { taskId: created.task.id, runId: created.run.id, retryOfRunId: runId, run: toSiteRunDto(created.run) };
}

export async function listSiteRecords(
  deps: SiteCollectionDeps,
  user: AuthUser,
  query: {
    page: number;
    pageSize: number;
    sourceId?: string;
    runId?: string;
    keyword?: string;
    runStatus?: "SUCCESS" | "FAILED";
    from?: string;
    to?: string;
  }
) {
  if (!hasPermission(user, "system:collection:record:list")) throw new ForbiddenError("当前账号没有采集记录查看权限");
  if (query.sourceId) {
    const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, query.sourceId)).limit(1);
    if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
    assertCanReadSiteTask(user, source);
  }
  const { skip, take } = getPagination(query.page, query.pageSize);
  const conditions = [
    query.sourceId ? eq(collectionRecords.sourceId, query.sourceId) : undefined,
    query.runId ? eq(collectionRecords.runId, query.runId) : undefined,
    query.runStatus ? eq(collectionRecords.runStatus, query.runStatus) : undefined,
    query.from ? gte(collectionRecords.collectedAt, new Date(query.from)) : undefined,
    query.to ? lte(collectionRecords.collectedAt, new Date(query.to)) : undefined,
    query.keyword
      ? or(
        ilike(collectionRecords.title, `%${query.keyword}%`),
        ilike(collectionRecords.url, `%${query.keyword}%`),
        ilike(collectionRecords.summary, `%${query.keyword}%`)
      )
      : undefined
  ].filter(Boolean);
  const where = and(...conditions as never[]);
  const [rows, totalRow] = await Promise.all([
    deps.db.select().from(collectionRecords)
      .where(where)
      .orderBy(desc(collectionRecords.collectedAt))
      .offset(skip)
      .limit(take),
    deps.db.select({ value: count() }).from(collectionRecords).where(where)
  ]);
  const sourceIds = [...new Set(rows.map((row) => row.sourceId).filter((id): id is string => Boolean(id)))];
  const sources = sourceIds.length
    ? await deps.db.select({ id: collectionSources.id, name: collectionSources.name })
      .from(collectionSources).where(inArray(collectionSources.id, sourceIds))
    : [];
  const nameById = new Map(sources.map((item) => [item.id, item.name]));
  return {
    items: rows.map((row) =>
      toSiteRecordDto(row, row.sourceId ? nameById.get(row.sourceId) ?? null : null)
    ),
    total: Number(totalRow[0]?.value ?? 0),
    page: query.page,
    pageSize: query.pageSize
  };
}

export async function getSiteRecord(deps: SiteCollectionDeps, user: AuthUser, id: string) {
  const [row] = await deps.db.select().from(collectionRecords).where(eq(collectionRecords.id, id)).limit(1);
  if (!row) throw new NotFoundError("采集记录不存在");
  if (row.sourceId) {
    const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, row.sourceId)).limit(1);
    if (source) assertCanReadSiteTask(user, source);
  }
  return {
    ...toSiteRecordDto(row),
    contentText: row.contentText,
    keywords: row.keywordsJson ?? [],
    rawData: row.rawDataJson,
    // AI 摘要：数据源开启后才会有值，界面据此显示「AI 摘要」与关键词命中信息
    aiSummary: readStoredAiSummary(row.rawDataJson),
    sourceType: "COLLECTED_WEB" as const,
    reviewed: row.reviewStatus === "REVIEWED"
  };
}

export type SiteTaskStats = {
  taskId: string;
  days: number;
  totals: {
    records: number;
    recordsSuccess: number;
    recordsFailed: number;
    runs: number;
    runsCompleted: number;
    runsPartial: number;
    runsFailed: number;
    runsCancelled: number;
    duplicates: number;
    avgDurationMs: number | null;
    lastRunAt: string | null;
  };
  /** 窗口内的审核分布 */
  review: { unreviewed: number; reviewed: number; rejected: number };
  /** 全量待审，用于「还有多少条没审」 */
  pendingReviewAll: number;
  trend: Array<{ date: string; success: number; failed: number }>;
  keywords: Array<{ keyword: string; count: number }>;
};


/**
 * 单任务看板：只读聚合，不额外落表。
 * 趋势按 Asia/Shanghai 自然日分桶；缺失日期补 0，避免图表断点。
 */
export async function getSiteTaskStats(
  deps: SiteCollectionDeps,
  user: AuthUser,
  id: string,
  days: number
): Promise<SiteTaskStats> {
  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanReadSiteTask(user, source);

  // 窗口按上海时区自然日取零点；原先用服务器本地时区，UTC 机器上首日会少算 8 小时
  const range = resolveStatsRange("day", days);
  const since = range.since;

  const dayExpr = sql<string>`to_char(${collectionRecords.collectedAt} at time zone 'Asia/Shanghai', 'YYYY-MM-DD')`;
  const [recordTotals] = await deps.db.select({
    total: count(),
    success: sql<number>`count(*) filter (where ${collectionRecords.runStatus} = 'SUCCESS')`,
    failed: sql<number>`count(*) filter (where ${collectionRecords.runStatus} = 'FAILED')`,
    unreviewed: sql<number>`count(*) filter (where ${collectionRecords.reviewStatus} = 'UNREVIEWED')`,
    reviewed: sql<number>`count(*) filter (where ${collectionRecords.reviewStatus} = 'REVIEWED')`,
    rejected: sql<number>`count(*) filter (where ${collectionRecords.reviewStatus} = 'REJECTED')`
  }).from(collectionRecords)
    .where(and(eq(collectionRecords.sourceId, id), gte(collectionRecords.collectedAt, since)));

  const [runTotals] = await deps.db.select({
    total: count(),
    completed: sql<number>`count(*) filter (where ${collectionRuns.status} = 'COMPLETED')`,
    partial: sql<number>`count(*) filter (where ${collectionRuns.status} = 'PARTIAL')`,
    failed: sql<number>`count(*) filter (where ${collectionRuns.status} = 'FAILED')`,
    cancelled: sql<number>`count(*) filter (where ${collectionRuns.status} = 'CANCELLED')`,
    duplicates: sql<number>`coalesce(sum(${collectionRuns.duplicateCount}), 0)`,
    avgDurationMs: sql<number | null>`avg(extract(epoch from (${collectionRuns.finishedAt} - ${collectionRuns.startedAt})) * 1000)`
  }).from(collectionRuns)
    .where(and(eq(collectionRuns.sourceId, id), gte(collectionRuns.startedAt, since)));

  const trendRows = await deps.db.select({
    date: dayExpr,
    status: collectionRecords.runStatus,
    value: count()
  }).from(collectionRecords)
    .where(and(eq(collectionRecords.sourceId, id), gte(collectionRecords.collectedAt, since)))
    .groupBy(dayExpr, collectionRecords.runStatus);

  const buckets = new Map<string, { date: string; success: number; failed: number }>();
  for (const date of range.buckets) {
    buckets.set(date, { date, success: 0, failed: 0 });
  }
  for (const row of trendRows) {
    const bucket = buckets.get(String(row.date));
    if (!bucket) continue;
    if (row.status === "SUCCESS") bucket.success += Number(row.value);
    else bucket.failed += Number(row.value);
  }

  const [allTimePending] = await deps.db.select({ value: count() })
    .from(collectionRecords)
    .where(and(eq(collectionRecords.sourceId, id), eq(collectionRecords.reviewStatus, "UNREVIEWED")));

  const keywordResult = await deps.db.execute(sql`
    select kw as keyword, count(*)::int as count
    from ${collectionRecords},
         jsonb_array_elements_text(coalesce(${collectionRecords.keywordsJson}, '[]'::jsonb)) as kw
    where ${collectionRecords.sourceId} = ${id}
      and ${collectionRecords.runStatus} = 'SUCCESS'
    group by kw
    order by count desc, kw asc
    limit 10
  `);

  const [latest] = await deps.db.select({ lastRunAt: collectionSources.lastRunAt })
    .from(collectionSources).where(eq(collectionSources.id, id)).limit(1);

  return {
    taskId: id,
    days,
    totals: {
      records: Number(recordTotals?.total ?? 0),
      recordsSuccess: Number(recordTotals?.success ?? 0),
      recordsFailed: Number(recordTotals?.failed ?? 0),
      runs: Number(runTotals?.total ?? 0),
      runsCompleted: Number(runTotals?.completed ?? 0),
      runsPartial: Number(runTotals?.partial ?? 0),
      runsFailed: Number(runTotals?.failed ?? 0),
      runsCancelled: Number(runTotals?.cancelled ?? 0),
      duplicates: Number(runTotals?.duplicates ?? 0),
      avgDurationMs: runTotals?.avgDurationMs == null ? null : Math.round(Number(runTotals.avgDurationMs)),
      lastRunAt: toIso(latest?.lastRunAt)
    },
    review: {
      unreviewed: Number(recordTotals?.unreviewed ?? 0),
      reviewed: Number(recordTotals?.reviewed ?? 0),
      rejected: Number(recordTotals?.rejected ?? 0)
    },
    pendingReviewAll: Number(allTimePending?.value ?? 0),
    trend: [...buckets.values()],
    keywords: (keywordResult as unknown as Array<{ keyword: string; count: number }>)
      .map((row) => ({ keyword: String(row.keyword), count: Number(row.count) }))
  };
}

const SITE_SCAN_JOB_ID = "collection-site-scan";
const SITE_SCAN_INTERVAL_MS = 10 * 60 * 1000;

/** 站点采集定时扫描：10 分钟检查一次，具体是否到点由每个数据源的 frequency 决定 */
export async function ensureSiteScanScheduler(
  queue: Pick<AppQueues["collectionFetch"], "upsertJobScheduler">
) {
  await queue.upsertJobScheduler(
    SITE_SCAN_JOB_ID,
    { every: SITE_SCAN_INTERVAL_MS },
    { name: "scan_site_tasks", data: {} }
  );
}

/** 一键采集：对全部启用的站点数据源各触发一次运行；逐条上报跳过原因 */
export async function runEnabledSiteTasks(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser
) {
  if (!hasPermission(actor, "system:collection:manual:create")) {
    throw new ForbiddenError("当前账号没有执行采集权限");
  }
  const sources = await deps.db.select().from(collectionSources)
    .where(and(eq(collectionSources.kind, "SITE"), eq(collectionSources.enabled, true)));
  const queued: Array<{ taskId: string; name: string; runId: string }> = [];
  const skipped: Array<{ taskId: string; name: string; reason: "DISABLED" | "INFLIGHT" | "NOT_OWNER" }> = [];

  for (const source of sources) {
    if (actor.role !== "SUPER_ADMIN" && source.createdById !== actor.id) {
      skipped.push({ taskId: source.id, name: source.name, reason: "NOT_OWNER" });
      continue;
    }
    const [inflight] = await deps.db.select({ id: collectionTasks.id }).from(collectionTasks)
      .where(and(eq(collectionTasks.sourceId, source.id), inArray(collectionTasks.status, [...INFLIGHT])))
      .limit(1);
    if (inflight) {
      skipped.push({ taskId: source.id, name: source.name, reason: "INFLIGHT" });
      continue;
    }
    const created = await createTaskAndRun(deps, source, actor.id);
    queued.push({ taskId: source.id, name: source.name, runId: created.run.id });
  }

  if (queued.length > 0) {
    await writeAuditLog({
      db: deps.db, request, actor,
      action: AUDIT_ACTIONS.COLLECTION_SITE_TASKS_TRIGGERED,
      targetType: "collection_source",
      afterJson: { queued: queued.length, skipped: skipped.length }
    });
  }
  return { queued, skipped };
}

/**
 * 定时扫描：按数据源 frequency 推导下次运行时间，到点且无进行中任务就入队。
 * 与旧文档采集的 24h 扫描互不影响。
 */
export async function scanDueSiteTasks(deps: SiteCollectionDeps) {
  const sources = await deps.db.select().from(collectionSources)
    .where(and(eq(collectionSources.kind, "SITE"), eq(collectionSources.enabled, true)));
  const now = Date.now();
  let enqueued = 0;

  for (const source of sources) {
    if (source.frequency === "MANUAL") continue;
    const due = nextSiteRunAt({
      frequency: source.frequency,
      lastRunAt: source.lastRunAt,
      createdAt: source.createdAt
    });
    if (!due || new Date(due).getTime() > now) continue;
    const [inflight] = await deps.db.select({ id: collectionTasks.id }).from(collectionTasks)
      .where(and(eq(collectionTasks.sourceId, source.id), inArray(collectionTasks.status, [...INFLIGHT])))
      .limit(1);
    if (inflight) continue;
    await createTaskAndRun(deps, source, source.createdById ?? null);
    enqueued += 1;
  }

  return { scanned: sources.length, enqueued };
}

type ReviewStatus = "REVIEWED" | "REJECTED";

/** 审核采集记录：支持单条与批量，同一套可读校验 */
export async function reviewSiteRecords(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  ids: string[],
  status: ReviewStatus
) {
  if (!hasPermission(actor, "system:collection:record:review")) {
    throw new ForbiddenError("当前账号没有采集记录审核权限");
  }
  const unique = [...new Set(ids)].slice(0, 200);
  if (unique.length === 0) return { updated: 0, ids: [] as string[] };

  const rows = await deps.db.select({ id: collectionRecords.id, sourceId: collectionRecords.sourceId })
    .from(collectionRecords).where(inArray(collectionRecords.id, unique));
  for (const row of rows) {
    if (!row.sourceId) continue;
    const [source] = await deps.db.select().from(collectionSources)
      .where(eq(collectionSources.id, row.sourceId)).limit(1);
    if (source) assertCanReadSiteTask(actor, source);
  }

  const updated = await deps.db.update(collectionRecords)
    .set({ reviewStatus: status })
    .where(inArray(collectionRecords.id, unique))
    .returning({ id: collectionRecords.id });

  await writeAuditLog({
    db: deps.db, request, actor,
    action: status === "REVIEWED"
      ? AUDIT_ACTIONS.COLLECTION_RECORD_APPROVED
      : AUDIT_ACTIONS.COLLECTION_RECORD_REJECTED,
    targetType: "collection_record",
    afterJson: { ids: updated.map((row) => row.id), status }
  });
  return { updated: updated.length, ids: updated.map((row) => row.id) };
}

/** 删除采集记录：只删记录本身，不影响数据源与运行历史 */
export async function deleteSiteRecords(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  ids: string[]
) {
  if (!hasPermission(actor, "system:collection:record:remove")) {
    throw new ForbiddenError("当前账号没有采集记录删除权限");
  }
  const unique = [...new Set(ids)].slice(0, 200);
  if (unique.length === 0) return { deleted: 0 };

  const rows = await deps.db.select({ id: collectionRecords.id, sourceId: collectionRecords.sourceId })
    .from(collectionRecords).where(inArray(collectionRecords.id, unique));
  for (const row of rows) {
    if (!row.sourceId) continue;
    const [source] = await deps.db.select().from(collectionSources)
      .where(eq(collectionSources.id, row.sourceId)).limit(1);
    if (source) assertCanReadSiteTask(actor, source);
  }

  const deleted = await deps.db.delete(collectionRecords)
    .where(inArray(collectionRecords.id, unique))
    .returning({ id: collectionRecords.id });

  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_RECORD_DELETED,
    targetType: "collection_record",
    afterJson: { ids: deleted.map((row) => row.id) }
  });
  return { deleted: deleted.length };
}

/**
 * 删除数据源：连带删除它的采集记录、运行与任务。
 * 有进行中的运行时拒绝，避免删除过程中 worker 继续写入。
 */
export async function deleteSiteTask(
  deps: SiteCollectionDeps,
  request: FastifyRequest,
  actor: AuthUser,
  id: string
) {
  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, id)).limit(1);
  if (!source || source.kind !== "SITE") throw new NotFoundError("采集任务不存在");
  assertCanOperateSiteTask(actor, source, "system:collection:auto:remove");

  const [inflight] = await deps.db.select({ id: collectionTasks.id }).from(collectionTasks)
    .where(and(eq(collectionTasks.sourceId, id), inArray(collectionTasks.status, [...INFLIGHT])))
    .limit(1);
  if (inflight) {
    throw new CollectionError("COLLECTION_INFLIGHT", "该数据源正在采集，请等待结束或取消后再删除");
  }

  const removed = await deps.db.transaction(async (tx) => {
    const records = await tx.delete(collectionRecords)
      .where(eq(collectionRecords.sourceId, id))
      .returning({ id: collectionRecords.id });
    await tx.delete(collectionRuns).where(eq(collectionRuns.sourceId, id));
    await tx.delete(collectionTasks).where(eq(collectionTasks.sourceId, id));
    await tx.delete(collectionSources).where(eq(collectionSources.id, id));
    return { records: records.length };
  });

  await writeAuditLog({
    db: deps.db, request, actor,
    action: AUDIT_ACTIONS.COLLECTION_SOURCE_DELETED,
    targetType: "collection_source",
    targetId: id,
    beforeJson: { name: source.name, sourceUrl: source.sourceUrl, records: removed.records }
  });
  return { deleted: true as const, records: removed.records };
}
