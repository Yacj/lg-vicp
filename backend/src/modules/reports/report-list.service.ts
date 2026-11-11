import type { FastifyInstance } from "fastify";
import type { AuthUser } from "../../shared/auth-user.js";
import { and, count, desc, eq, ilike, isNull, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { aiConversations, projects, reports, reportSnapshots, users } from "../../db/schema.js";
import { paginationQuerySchema, getPagination } from "../../shared/pagination.js";
import { customerCandidateName, customerEntityText, customerName } from "../../shared/customer-display.js";
import { reportListTitle } from "./report-access.js";


export const platformReportListQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(100).optional(), projectId: z.uuid().optional(),
  affiliation: z.enum(["all", "linked", "standalone"]).default("all"),
  status: z.enum(["DRAFT", "QUEUED", "GENERATING", "READY", "FAILED", "CANCELLED", "PENDING_REVIEW", "APPROVED", "REJECTED"]).optional()
});
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** 仅展示白名单字段，不把contentJson/快照整体序列化成内容摘要。 */
export function reportContentSummary(content: unknown, snapshot: unknown): string {
  const model = record(record(snapshot).documentModel);
  const candidates = Array.isArray(model.solutions) ? model.solutions.map(record) : [];
  if (candidates.length) return candidates.slice(0, 2).map(c => [customerCandidateName(c),
    typeof c.thicknessMm === "number" ? `${c.thicknessMm}mm` : null,
    typeof c.kValue === "number" ? `K=${c.kValue}` : null].filter(Boolean).join("，")).join("；");
  const item = record(content);
  const summary = typeof item.summary === "string" ? item.summary.trim() : "";
  return summary && !summary.includes("{") ? customerEntityText(summary, candidates).slice(0, 140) : "点击查看报告正文";
}
export async function listPlatformReports(app: FastifyInstance, user: AuthUser, query: z.infer<typeof platformReportListQuerySchema>) {
  const admin = user.clientType === "B_ADMIN" && user.role === "SUPER_ADMIN";
  const where = and(isNull(reports.deletedAt), admin ? undefined : eq(reports.createdById, user.id),
    query.projectId ? eq(reports.projectId, query.projectId) : undefined,
    query.affiliation === "linked" ? isNotNull(reports.projectId) : query.affiliation === "standalone" ? isNull(reports.projectId) : undefined,
    query.status ? eq(reports.status, query.status) : undefined,
    query.keyword ? or(ilike(sql<string>`${reports.contentJson}->>'title'`, `%${query.keyword}%`), ilike(reports.reportType, `%${query.keyword}%`)) : undefined);
  const { skip, take } = getPagination(query.page, query.pageSize);
  const [rows, [total]] = await Promise.all([
    app.db.select({ report: reports, creatorName: users.displayName,
      project: { id: projects.id, name: projects.name }, conversation: { id: aiConversations.id, title: aiConversations.title }, snapshot: reportSnapshots.dataJson })
      .from(reports).leftJoin(users, eq(users.id, reports.createdById))
      .leftJoin(projects, and(eq(projects.id, reports.projectId), isNull(projects.deletedAt)))
      .leftJoin(aiConversations, and(eq(aiConversations.id, reports.conversationId), isNull(aiConversations.deletedAt)))
      .leftJoin(reportSnapshots, eq(reportSnapshots.reportId, reports.id))
      .where(where).orderBy(desc(reports.createdAt)).offset(skip).limit(take),
    app.db.select({ value: count() }).from(reports).where(where)
  ]);
  return { items: rows.map(row => ({ id: row.report.id, title: customerName(reportListTitle(row.report), "报告"),
    summary: reportContentSummary(row.report.contentJson, row.snapshot), reportType: row.report.reportType,
    status: row.report.status, publishedAt: row.report.publishedAt, createdAt: row.report.createdAt,
    creator: { name: customerName(record(row.snapshot).generatedByName, customerName(row.creatorName, "未记录姓名")) }, project: row.project?.id ? row.project : null,
    conversation: row.conversation?.id ? { id: row.conversation.id, title: customerName(row.conversation.title, "AI对话") } : null
  })), total: total?.value ?? 0, page: query.page, pageSize: query.pageSize };
}
