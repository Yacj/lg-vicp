/**
 * searchCollectedRecords 只读检索：参数化查询，模型不能执行任意 SQL。
 * 只返回「当前用户有权看到」且「任务显式开启 AI 查询」的采集记录；
 * 记录标注为未审核采集来源，不代表知识库发布或正式标准审核通过。
 */
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import { collectionRecords, collectionSources } from "../../../db/schema.js";
import type { AuthUser } from "../../../shared/auth-user.js";

export type CollectedRecordHit = {
  recordId: string;
  taskId: string;
  taskName: string;
  title: string;
  sourceUrl: string;
  collectedAt: string;
  publishedAt: string | null;
  excerpt: string;
  sourceType: "COLLECTED_WEB";
  reviewStatus: "UNREVIEWED" | "REVIEWED" | "REJECTED";
  visibility: "PRIVATE" | "B_ADMIN" | "AUTHENTICATED";
  /** 可信状态：采集成功但未经人工审核 */
  trust: "UNREVIEWED_COLLECTED_SOURCE";
};

export type SearchCollectedRecordsInput = {
  query: string;
  taskIds?: string[];
  from?: string | null;
  to?: string | null;
  limit?: number;
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function toIso(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function excerptOf(text: string | null, summary: string | null, query: string): string {
  const source = (text ?? summary ?? "").replace(/\s+/g, " ").trim();
  if (!source) return "";
  const needle = query.trim().toLowerCase();
  const index = needle ? source.toLowerCase().indexOf(needle) : -1;
  if (index > 120) {
    const start = Math.max(0, index - 80);
    return `…${source.slice(start, start + 420)}`;
  }
  return source.slice(0, 420);
}

export async function searchCollectedRecords(
  deps: { db: Database },
  user: AuthUser,
  input: SearchCollectedRecordsInput
): Promise<{ records: CollectedRecordHit[]; note: string }> {
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
  const needle = `%${escapeLike(input.query.trim())}%`;
  const isAdminSurface = user.role === "SUPER_ADMIN" || (user.permissionCodes ?? []).includes("system:collection:record:list");
  const isClientSurface = user.clientType === "C_APP" || user.clientType === "PC_AI" || user.app === "CLIENT";
  if (!isAdminSurface && !isClientSurface) {
    return { records: [], note: "当前账号没有可用的采集资料来源" };
  }

  const visibilityCondition = isAdminSurface
    ? or(
      eq(collectionSources.visibility, "B_ADMIN"),
      eq(collectionSources.visibility, "AUTHENTICATED"),
      and(eq(collectionSources.visibility, "PRIVATE"), eq(collectionSources.createdById, user.id))
    )
    : eq(collectionSources.visibility, "AUTHENTICATED");

  const conditions = [
    eq(collectionSources.kind, "SITE"),
    eq(collectionSources.aiQueryEnabled, true),
    eq(collectionRecords.runStatus, "SUCCESS"),
    visibilityCondition,
    input.taskIds && input.taskIds.length > 0 ? inArray(collectionRecords.sourceId, input.taskIds) : undefined,
    input.from ? gte(collectionRecords.collectedAt, new Date(input.from)) : undefined,
    input.to ? lte(collectionRecords.collectedAt, new Date(input.to)) : undefined,
    or(
      ilike(collectionRecords.title, needle),
      ilike(collectionRecords.summary, needle),
      sql`${collectionRecords.contentText} ilike ${needle}`
    )
  ].filter(Boolean);

  const rows = await deps.db.select({
    recordId: collectionRecords.id,
    taskId: collectionRecords.sourceId,
    taskName: collectionSources.name,
    title: collectionRecords.title,
    sourceUrl: collectionRecords.url,
    collectedAt: collectionRecords.collectedAt,
    publishedAt: collectionRecords.publishedAt,
    summary: collectionRecords.summary,
    contentText: collectionRecords.contentText,
    reviewStatus: collectionRecords.reviewStatus,
    visibility: collectionSources.visibility
  }).from(collectionRecords)
    .innerJoin(collectionSources, eq(collectionSources.id, collectionRecords.sourceId))
    .where(and(...conditions as never[]))
    .orderBy(desc(collectionRecords.collectedAt))
    .limit(limit);

  const records: CollectedRecordHit[] = rows.map((row) => ({
    recordId: row.recordId,
    taskId: row.taskId ?? "",
    taskName: row.taskName,
    title: row.title,
    sourceUrl: row.sourceUrl,
    collectedAt: toIso(row.collectedAt)!,
    publishedAt: toIso(row.publishedAt),
    excerpt: excerptOf(row.contentText, row.summary, input.query),
    sourceType: "COLLECTED_WEB",
    reviewStatus: row.reviewStatus,
    visibility: row.visibility,
    trust: "UNREVIEWED_COLLECTED_SOURCE"
  }));

  return {
    records,
    note: records.length === 0
      ? "未检索到被允许 AI 查询的采集记录"
      : "以上为站外采集的未审核来源，只能作为线索引用，不得表述为现行标准或已审核结论"
  };
}
