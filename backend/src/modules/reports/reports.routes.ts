import { disableReportShareLinks, listOwnReportShareLinks } from "./report-share-links.js";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { env } from "../../config/env.js";
import { aiConversations, aiMessages, asyncTasks, files, projects, reportArtifacts, reports, reportSources, reportSnapshots, users } from "../../db/schema.js";
import { customerName } from "../../shared/customer-display.js";
import { reportCustomerContent } from "./report-customer-content.js";
import { reportContentSummary } from "./report-list.service.js";
import { QUEUE_NAMES } from "../../queues/queues.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ForbiddenError, NotFoundError } from "../../shared/errors.js";
import { canManageProject } from "../../shared/permissions.js";
import { getPagination, paginationQuerySchema } from "../../shared/pagination.js";
import { ok } from "../../shared/response.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { assertPublishable } from "./report-review.service.js";
import {
  canManageReport,
  canViewReport,
  resolveReportProjectId,
  toMyReportItem,
  assertReportProjectRequirement
} from "./report-access.js";
import { generateTemplateReport } from "./report-snapshot.service.js";
import { retryReport } from "./report-generation.service.js";
import { renderReportPdfPreview } from "./report-pdf-preview.js";
import {
  generatableReportTypeSchema,
  isTemplateBackedReportType,
  listPublicReportTypes,
  resolveReportType
} from "./report-types.js";
import { publicReportTypeDto } from "./report-settings.schemas.js";
import { buildSolutionReportTitle, normalizeSolutionReportTitle, SOLUTION_REPORT_TITLE_MAX } from "./solution-report-title.js";
import { suggestSolutionReportTitle } from "./solution-report-title.service.js";

const createReportBodySchema = z.object({
  projectId: z.uuid("项目 ID 格式不正确").nullable().optional(),
  conversationId: z.uuid("AI 会话 ID 格式不正确").nullable().optional(),
  solutionSnapshotId: z.uuid("方案快照 ID 格式不正确").optional(),
  reportType: generatableReportTypeSchema,
  contentJson: z.record(z.string(), z.unknown()).default({}),
  sourceMessageIds: z.array(z.uuid("AI 回答 ID 格式不正确")).max(20, "一次最多选择 20 条 AI 回答").optional(),
  /** 客户可改的报告名称；不传则按「项目/城市 + 部位 + 体系」规则生成。 */
  title: z.string().trim().min(1, "报告名称不能为空").max(SOLUTION_REPORT_TITLE_MAX, `报告名称最多 ${SOLUTION_REPORT_TITLE_MAX} 个字`).optional()
});
const reportParamsSchema = z.object({ id: z.uuid("报告 ID 格式不正确") });
const myReportsQuerySchema = paginationQuerySchema.extend({
  projectId: z.uuid("项目 ID 格式不正确").optional()
});
const linkProjectBodySchema = z.object({
  projectId: z.uuid("项目 ID 格式不正确")
});
const artifactParamsSchema = z.object({
  id: z.uuid("报告 ID 格式不正确"),
  type: z.enum(["HTML", "IMAGE", "WORD", "PDF"])
});

async function getReportWithProject(app: FastifyInstance, id: string) {
  const [row] = await app.db.select({ report: reports, project: projects })
    .from(reports).leftJoin(projects, and(eq(projects.id, reports.projectId), isNull(projects.deletedAt)))
    .where(and(eq(reports.id, id), isNull(reports.deletedAt))).limit(1);
  return row?.report.projectId && !row.project ? undefined : row;
}

function uniqueIds(ids: string[] | undefined) {
  return [...new Set(ids ?? [])];
}

export async function reportRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();

  /**
   * 报告名称建议：生成前给客户看一眼默认叫什么，客户可以改。
   * 规则只写在后端一份（solution-report-title.ts），前端不重复实现。
   */
  route.get("/reports/solution-title", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / 报告"],
      summary: "按规则生成方案报告名称（供客户修改）",
      querystring: z.object({ conversationId: z.uuid("AI 会话 ID 格式不正确") })
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await suggestSolutionReportTitle(app, user, request.query.conversationId));
  });

  route.get("/reports/types", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / 报告"],
      summary: "系统预置报告类型（不含内部模板版本与渲染细节）",
      response: { 200: z.object({
        success: z.boolean(),
        data: z.object({ items: z.array(publicReportTypeDto) }),
        requestId: z.string()
      }) }
    }
  }, async (request) => {
    return ok(request, { items: listPublicReportTypes() });
  });

  route.get("/reports/my", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / 报告"],
      summary: "当前用户的报告列表（可按项目筛选，无项目时 project 为 null）",
      querystring: myReportsQuerySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const { skip, take } = getPagination(request.query.page, request.query.pageSize);
    const where = and(
      eq(reports.createdById, user.id),
      isNull(reports.deletedAt),
      request.query.projectId ? eq(reports.projectId, request.query.projectId) : undefined
    );
    const [rows, [totalRow]] = await Promise.all([
      app.db.select({ report: reports, project: projects })
        .from(reports)
        .leftJoin(projects, and(eq(projects.id, reports.projectId), isNull(projects.deletedAt)))
        .where(where)
        .orderBy(desc(reports.createdAt))
        .offset(skip)
        .limit(take),
      app.db.select({ value: count() }).from(reports).where(where)
    ]);
    return ok(request, {
      items: rows.map((row) => toMyReportItem(row.report, row.project ? { id: row.project.id, name: row.project.name } : null)),
      total: totalRow?.value ?? 0,
      page: request.query.page,
      pageSize: request.query.pageSize
    });
  });

  route.post("/reports", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "创建并排队生成报告", body: createReportBodySchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    let conversation: typeof aiConversations.$inferSelect | null = null;
    if (request.body.conversationId) {
      const [found] = await app.db.select().from(aiConversations)
        .where(eq(aiConversations.id, request.body.conversationId)).limit(1);
      if (!found || (found.userId !== user.id && user.role !== "SUPER_ADMIN")) {
        throw new NotFoundError("AI 会话不存在或无权使用");
      }
      conversation = found;
    }
    const projectId = conversation
      ? resolveReportProjectId(conversation.projectId)
      : request.body.projectId ?? null;
    const project = projectId
      ? (await app.db.select().from(projects).where(and(
        eq(projects.id, projectId), isNull(projects.deletedAt)
      )).limit(1))[0] ?? null
      : null;
    if (projectId && (!project || !canManageProject(user, project))) {
      throw new NotFoundError("项目不存在或无权生成报告");
    }
    const typeDef = resolveReportType(request.body.reportType);
    if ((typeDef.code === "technical_scheme" || typeDef.code === "project_brief")
      && conversation && request.body.projectId !== undefined && request.body.projectId !== conversation.projectId)
      throw new NotFoundError("方案会话与请求项目不一致");
    assertReportProjectRequirement({ requiresProject: typeDef.requiresProject, projectId });

    if (isTemplateBackedReportType(typeDef.code)) {
      const result = await generateTemplateReport(app, request, user, {
        reportType: typeDef.code,
        projectId,
        conversationId: request.body.conversationId ?? null,
        title: normalizeSolutionReportTitle(request.body.title) || null,
        solutionSnapshotId: request.body.solutionSnapshotId,
        solutionAuthorization: conversation ? { reportAuthorization: { userId: user.id, conversationId: conversation.id } } : undefined
      });
      return ok(request, {
        message: "报告已进入生成队列",
        report: result.report,
        taskId: result.taskId,
        solutionSnapshotId: result.solutionSnapshotId,
        status: result.report.status,
        reused: result.reused
      });
    }

    const sourceMessageIds = uniqueIds(request.body.sourceMessageIds);
    const sourceRows = sourceMessageIds.length > 0
      ? await app.db.select({ message: aiMessages, conversation: aiConversations })
        .from(aiMessages)
        .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
        .where(inArray(aiMessages.id, sourceMessageIds))
      : [];
    if (sourceRows.length !== sourceMessageIds.length) {
      throw new NotFoundError("选择的 AI 回答不存在或无权使用");
    }
    for (const source of sourceRows) {
      if (
        source.message.role !== "ASSISTANT" ||
        source.message.status !== "COMPLETED" ||
        (source.conversation.userId !== user.id && user.role !== "SUPER_ADMIN") ||
        (request.body.conversationId && source.conversation.id !== request.body.conversationId) ||
        (projectId && source.conversation.projectId !== projectId)
      ) {
        throw new NotFoundError("选择的 AI 回答不存在或无权使用");
      }
    }
    const orderedSources = sourceMessageIds
      .map((id) => sourceRows.find((source) => source.message.id === id))
      .filter((source): source is NonNullable<typeof source> => Boolean(source));
    const contentJson = Object.keys(request.body.contentJson).length > 0 || orderedSources.length === 0
      ? request.body.contentJson
      : {
        selectedAnswers: orderedSources.map((source, index) => ({
          index: index + 1,
          messageId: source.message.id,
          content: source.message.content,
          model: source.message.model,
          createdAt: source.message.createdAt
        }))
      };

    const result = await app.db.transaction(async (tx) => {
      const [report] = await tx.insert(reports).values({
        projectId,
        conversationId: request.body.conversationId ?? orderedSources[0]?.conversation.id,
        reportType: request.body.reportType,
        contentJson: normalizeSolutionReportTitle(request.body.title)
          ? { ...contentJson, title: normalizeSolutionReportTitle(request.body.title) }
          : contentJson,
        status: "QUEUED",
        createdById: user.id
      }).returning();
      if (orderedSources.length > 0) {
        await tx.insert(reportSources).values(orderedSources.map((source, index) => ({
          reportId: report!.id,
          messageId: source.message.id,
          sortOrder: index,
          snapshotContent: source.message.content,
          snapshotMetadata: {
            provider: source.message.provider,
            model: source.message.model,
            promptTemplateVersion: source.message.promptTemplateVersion,
            createdAt: source.message.createdAt
          }
        })));
      }
      const [task] = await tx.insert(asyncTasks).values({
        queueName: QUEUE_NAMES.REPORT_GENERATION,
        jobType: "generate_report",
        businessType: "report",
        businessId: report!.id,
        payload: { reportId: report!.id }
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: projectId ?? undefined,
        action: AUDIT_ACTIONS.REPORT_QUEUED, targetType: "report", targetId: report!.id,
        afterJson: {
          reportId: report!.id,
          taskId: task!.id,
          reportType: report!.reportType,
          sourceMessageIds
        }
      });
      return { report: report!, task: task! };
    });

    try {
      const job = await app.queues.reportGeneration.add(
        "generate_report",
        { taskId: result.task.id, reportId: result.report.id },
        { jobId: result.task.id }
      );
      await app.db.update(asyncTasks).set({ bullJobId: String(job.id), updatedAt: new Date() })
        .where(eq(asyncTasks.id, result.task.id));
    } catch (error) {
      await app.db.update(reports).set({ status: "FAILED", errorMessage: "报告任务投递失败", updatedAt: new Date() })
        .where(eq(reports.id, result.report.id));
      await app.db.update(asyncTasks).set({ status: "FAILED", errorMessage: "报告任务投递失败", updatedAt: new Date() })
        .where(eq(asyncTasks.id, result.task.id));
      throw error;
    }

    return ok(request, {
      message: "报告已进入生成队列",
      report: result.report,
      taskId: result.task.id
    });
  });

  route.get("/reports/:id", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "获取报告详情", params: reportParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canViewReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权查看");
    const isManager = canManageReport(user, row.report, row.project);
    // 非管理者只能看已显式发布的报告；未发布草稿不因项目可见性而暴露。
    if (!isManager && !row.report.publishedAt) throw new NotFoundError("报告尚未发布");
    const artifacts = await app.db.select({ id: reportArtifacts.id, reportId: reportArtifacts.reportId,
      type: reportArtifacts.type, createdAt: reportArtifacts.createdAt,
      file: { id: files.id, originalName: files.originalName, mimeType: files.mimeType, sizeBytes: files.sizeBytes, status: files.status } }).from(reportArtifacts)
      .innerJoin(files, eq(files.id, reportArtifacts.fileId))
      .where(and(eq(reportArtifacts.reportId, row.report.id), eq(files.status, "READY"), isNull(files.deletedAt)));
    const sources = await app.db.select().from(reportSources)
      .where(eq(reportSources.reportId, row.report.id))
      .orderBy(asc(reportSources.sortOrder));
    const [snapshot] = await app.db.select().from(reportSnapshots).where(eq(reportSnapshots.reportId, row.report.id)).limit(1);
    const [creator] = await app.db.select({ name: users.displayName }).from(users).where(eq(users.id, row.report.createdById)).limit(1);
    const [task] = await app.db.select().from(asyncTasks).where(and(eq(asyncTasks.businessType, "report"),
      eq(asyncTasks.businessId, row.report.id))).orderBy(desc(asyncTasks.createdAt)).limit(1);
    return ok(request, {
      report: row.report,
      creator: { name: customerName(snapshot?.dataJson.generatedByName, customerName(creator?.name, "未记录姓名")) },
      displayContent: snapshot?.dataJson.documentModel
        ? { "内容摘要": reportContentSummary(row.report.contentJson, snapshot.dataJson) }
        : reportCustomerContent(row.report.contentJson),
      project: row.project ? { id: row.project.id, name: row.project.name } : null,
      sources,
      artifacts,
      shareLinks: await listOwnReportShareLinks(app, user.id, row.report.id, artifacts.map(item => item.id)),
      // 冻结快照含候选/计算/企业配置原始资料，只对管理者暴露。
      solutionSnapshotId: isManager ? (snapshot?.dataJson.solutionSnapshotId ?? null) : null,
      task: task ? { id: task.id, status: task.status, progress: task.progress, errorMessage: task.errorMessage } : null,
      availableFormats: artifacts.map((item) => item.type)
    });
  });

  route.patch("/reports/:id/project", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / 报告"],
      summary: "将独立报告关联到项目（只改 projectId，不重新生成内容）",
      params: reportParamsSchema,
      body: linkProjectBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canManageReport(user, row.report, row.project)) {
      throw new NotFoundError("报告不存在或无权关联项目");
    }
    const [project] = await app.db.select().from(projects).where(and(
      eq(projects.id, request.body.projectId), isNull(projects.deletedAt)
    )).limit(1);
    if (!project) {
      throw new NotFoundError("项目不存在或已删除");
    }
    if (!canManageProject(user, project)) {
      // 以前笼统说「项目不存在或无权关联」，客户不知道是自己没权限还是项目没了
      throw new ForbiddenError("只有该项目的创建人可以关联报告；如需关联，请让项目创建人操作");
    }
    const updated = await app.db.transaction(async (tx) => {
      const [report] = await tx.update(reports)
        .set({ projectId: project.id, updatedAt: new Date() })
        .where(eq(reports.id, row.report.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: project.id,
        action: AUDIT_ACTIONS.REPORT_PROJECT_LINKED, targetType: "report", targetId: row.report.id,
        beforeJson: { projectId: row.report.projectId },
        afterJson: { projectId: project.id }
      });
      return report!;
    });
    return ok(request, {
      message: "报告已关联项目",
      report: updated,
      project: { id: project.id, name: project.name }
    });
  });

  route.post("/reports/:id/generate", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "将报告草稿加入导出队列", params: reportParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canManageReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权生成");
    const result = await retryReport(app, request, user, row.report.id);
    return ok(request, { message: "报告已进入生成队列", reportId: result.reportId, taskId: result.taskId, status: result.status, reused: result.reused });
  });

  route.post("/reports/:id/retry", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "失败报告按原快照重新入队生成", params: reportParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canManageReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权重新生成");
    const result = await retryReport(app, request, user, row.report.id);
    return ok(request, { message: "报告已重新进入生成队列", reportId: result.reportId, taskId: result.taskId, status: result.status });
  });

  route.post("/reports/:id/publish", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "发布报告", params: reportParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canManageReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权发布");
    // 模板报告必须先审核通过（APPROVED）才能发布；AI 会话报告保持现状（READY 即可发布）
    assertPublishable(row.report);
    const report = await app.db.transaction(async (tx) => {
      const [updated] = await tx.update(reports).set({ publishedAt: new Date(), updatedAt: new Date() })
        .where(eq(reports.id, row.report.id)).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: row.report.projectId ?? undefined,
        action: AUDIT_ACTIONS.REPORT_PUBLISHED, targetType: "report", targetId: row.report.id,
        beforeJson: { publishedAt: row.report.publishedAt }, afterJson: { publishedAt: updated!.publishedAt }
      });
      return updated!;
    });
    return ok(request, { message: "报告发布成功", report });
  });

  const readableArtifact = async (request: import("fastify").FastifyRequest, id: string, type: z.infer<typeof artifactParamsSchema>["type"]) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, id);
    if (!row || !canViewReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权下载");
    if (!canManageReport(user, row.report, row.project) && !row.report.publishedAt) throw new NotFoundError("报告尚未发布");
    const [artifact] = await app.db.select({ file: files }).from(reportArtifacts)
      .innerJoin(files, eq(files.id, reportArtifacts.fileId))
      .where(and(eq(reportArtifacts.reportId, row.report.id), eq(reportArtifacts.type, type),
        eq(files.status, "READY"), isNull(files.deletedAt))).limit(1);
    if (!artifact) throw new NotFoundError("请求的报告格式尚未生成或已失效");
    return { user, row, artifact };
  };
  const artifactUrl = async (request: import("fastify").FastifyRequest<{ Params: z.infer<typeof artifactParamsSchema> }>, preview = false) => {
    const { user, row, artifact } = await readableArtifact(request, request.params.id, request.params.type);
    const url = preview ? await app.storage.createPreviewUrl(artifact.file.objectKey, env.STORAGE_PRESIGN_EXPIRES_SECONDS)
      : await app.storage.createDownloadUrl(artifact.file.objectKey, artifact.file.originalName, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
    await writeAuditLog({ db: app.db, request, actor: user, projectId: row.report.projectId ?? undefined,
      action: AUDIT_ACTIONS.REPORT_DOWNLOADED, targetType: "report", targetId: row.report.id,
      afterJson: { type: request.params.type, mode: preview ? "PREVIEW" : "DOWNLOAD" } });
    return ok(request, { url, expiresIn: env.STORAGE_PRESIGN_EXPIRES_SECONDS });
  };
  route.get("/reports/:id/artifacts/:type/download-url", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "获取报告文件下载地址", params: artifactParamsSchema }
  }, request => artifactUrl(request));
  route.get("/reports/:id/artifacts/:type/preview-url", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "获取受控报告预览地址（PDF/图片）",
      params: artifactParamsSchema.extend({ type: z.enum(["PDF", "IMAGE"]) }) }
  }, request => artifactUrl(request, true));

  route.get("/reports/:id/artifacts/:type/pages/:page", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "读取已生成PDF的受控页面预览",
      params: artifactParamsSchema.extend({ type: z.literal("PDF"), page: z.coerce.number().int().min(1).max(500) }) }
  }, async (request, reply) => {
    const { user, row, artifact } = await readableArtifact(request, request.params.id, "PDF");
    const page = await renderReportPdfPreview(() => app.storage.getObject(artifact.file.objectKey), request.params.page);
    reply.header("Cache-Control", "private, no-store");
    await writeAuditLog({ db: app.db, request, actor: user, projectId: row.report.projectId ?? undefined,
      action: AUDIT_ACTIONS.REPORT_DOWNLOADED, targetType: "report", targetId: row.report.id,
      afterJson: { type: "PDF", mode: "PAGE_PREVIEW", pageNumber: page.pageNumber, pdfSha256: page.pdfSha256 } });
    return ok(request, page);
  });

  route.delete("/reports/:id", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / 报告"], summary: "删除报告", params: reportParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await getReportWithProject(app, request.params.id);
    if (!row || !canManageReport(user, row.report, row.project)) throw new NotFoundError("报告不存在或无权删除");
    await app.db.transaction(async (tx) => {
      await tx.update(reports).set({ deletedAt: new Date(), publishedAt: null, updatedAt: new Date() })
        .where(eq(reports.id, row.report.id));
      const artifacts = await tx.select({ id: reportArtifacts.id }).from(reportArtifacts)
        .where(eq(reportArtifacts.reportId, row.report.id));
      const disabledShares = await disableReportShareLinks(tx, row.report.id, artifacts.map((item) => item.id));
      for (const share of disabledShares) {
        await writeAuditLog({
          db: tx, request, actor: user, projectId: share.projectId ?? undefined,
          action: AUDIT_ACTIONS.SHARE_LINK_DISABLED, targetType: "share_link", targetId: share.id
        });
      }
      await writeAuditLog({
        db: tx, request, actor: user, projectId: row.report.projectId ?? undefined,
        action: AUDIT_ACTIONS.REPORT_DELETED, targetType: "report", targetId: row.report.id,
        beforeJson: row.report
      });
    });
    return ok(request, { message: "报告已删除" });
  });
}
