import type { FastifyInstance } from "fastify";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { DbExecutor } from "../../db/client.js";
import { shareLinks } from "../../db/schema.js";

/** 精确指向本报告或本报告文件的分享链接，不限创建者。 */
export function reportSharePredicate(reportId: string, artifactIds: readonly string[]) {
  return or(
    and(eq(shareLinks.targetType, "REPORT"), eq(shareLinks.targetId, reportId)),
    artifactIds.length ? and(eq(shareLinks.targetType, "REPORT_ARTIFACT"), inArray(shareLinks.targetId, [...artifactIds])) : undefined
  );
}

/** 已通过报告可见性校验后，仍只返回本人创建、且精确指向本报告/文件的分享元数据。 */
export function ownReportSharePredicate(userId: string, reportId: string, artifactIds: readonly string[]) {
  return and(eq(shareLinks.createdById, userId), reportSharePredicate(reportId, artifactIds));
}

export async function listOwnReportShareLinks(app: FastifyInstance, userId: string, reportId: string, artifactIds: readonly string[]) {
  return app.db.select({ id: shareLinks.id, token: shareLinks.token, targetType: shareLinks.targetType,
    targetId: shareLinks.targetId, projectId: shareLinks.projectId, createdById: shareLinks.createdById,
    title: shareLinks.title, enabled: shareLinks.enabled, expiresAt: shareLinks.expiresAt, maxViews: shareLinks.maxViews,
    viewCount: shareLinks.viewCount, createdAt: shareLinks.createdAt, updatedAt: shareLinks.updatedAt }).from(shareLinks)
    .where(ownReportSharePredicate(userId, reportId, artifactIds)).orderBy(desc(shareLinks.createdAt));
}

/** 报告删除后链接必须立即失效，否则匿名访问仍能为产物重新签发下载地址。 */
export async function disableReportShareLinks(db: DbExecutor, reportId: string, artifactIds: readonly string[]) {
  return db.update(shareLinks)
    .set({ enabled: false, updatedAt: new Date() })
    .where(and(reportSharePredicate(reportId, artifactIds), eq(shareLinks.enabled, true)))
    .returning({ id: shareLinks.id, projectId: shareLinks.projectId });
}
