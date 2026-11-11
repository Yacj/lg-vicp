import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { aiConversations, asyncTasks, reports, reportSnapshots, users, projects } from "../../db/schema.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { QUEUE_NAMES } from "../../queues/queues.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { queueReportGeneration } from "../reports/report-generation.service.js";
import { referenceSchemeDocumentSchema, REFERENCE_SCHEME_NOTICE } from "../reports/reference-scheme-document.js";
import { hasReferenceReportAuthorization } from "./report-authorization.js";
import { loadReferenceSchemeSource } from "./reference-scheme-source.service.js";
import type { ReferenceReadContext } from "./reference-candidate-resolver.service.js";
import type { ToolRuntimeContext } from "./tools/tool-runtime.js";
import { toolError, toolOk } from "./tools/tool-output.js";
import { assertSolutionAccess } from "./solution-state.service.js";
import { readReferenceFactHistory } from "./reference-fact-history.js";
import { canManageProject } from "../../shared/permissions.js";
import { NotFoundError } from "../../shared/errors.js";

/** 已确认方案之后的新阅读不能被旧Snapshot覆盖；明确指向已确认/已选方案及UI动作仍走正式路径。 */
export async function preferCurrentReadingReport(ctx: ReferenceReadContext & Pick<ToolRuntimeContext, "reportAuthorization">,
  active: { confirmedSnapshotId: string | null; updatedAt: Date } | null) {
  if (!active?.confirmedSnapshotId || ctx.reportAuthorization || !ctx.domainDecision?.semantic
    || ["CURRENT_CONFIRMED", "CURRENT_SELECTED"].includes(ctx.domainDecision.semantic.reference.scope)) return false;
  if (ctx.domainDecision.semantic.reportSource?.kind === "SOURCE_CONFLICT") return true;
  const latest = (await readReferenceFactHistory(ctx.app, ctx.conversation.id))[0];
  const scope = (latest?.metadata as { queryScope?: typeof ctx.conversation })?.queryScope;
  return !!latest && scope?.id === ctx.conversation.id && scope.userId === ctx.user.id && scope.clientApp === ctx.conversation.clientApp
    && scope.projectId === ctx.conversation.projectId && latest.createdAt.getTime() > active.updatedAt.getTime();
}

/** 参考报告拥有独立输出身份；绝不创建/确认Solution Snapshot，正式报告入口不变。 */
export async function generateReferenceSchemeReport(ctx: ReferenceReadContext & Pick<ToolRuntimeContext, "reportAuthorization">) {
  if (!hasReferenceReportAuthorization(ctx)) return toolError({ code: "REPORT_AUTHORIZATION_REQUIRED", message: "本轮没有明确的报告生成授权。" });
  const source = await loadReferenceSchemeSource(ctx);
  if (!source?.sourceMessageId) return toolError({ code: "REFERENCE_REPORT_SOURCE_REQUIRED",
    message: "可以先做参考报告。请明确要整理刚才哪款产品或哪条做法；如果资料已经更新，我会先重新查给你看，再保留原值和具体问题生成PDF。" });
  const sourceFingerprint = createHash("sha256").update(JSON.stringify(source)).digest("hex");
  const result = await ctx.app.db.transaction(async tx => {
    await tx.select().from(aiConversations).where(eq(aiConversations.id, ctx.conversation.id)).for("update");
    const current = await assertSolutionAccess(tx, ctx.user, ctx.conversation.id);
    if (current.projectId !== ctx.conversation.projectId) throw new Error("会话项目已变化，请重新查询资料。");
    if (current.projectId) {
      const [project] = await tx.select().from(projects).where(eq(projects.id, current.projectId)).limit(1);
      if (!project || project.deletedAt || !canManageProject(ctx.user, project)) throw new NotFoundError("项目不存在或无权生成报告");
    }
    const previous = await tx.select().from(reports).where(and(eq(reports.conversationId, current.id), eq(reports.createdById, ctx.user.id),
      eq(reports.reportType, "reference_scheme"))).orderBy(desc(reports.createdAt)).limit(20);
    const reused = previous.find(report => !report.deletedAt && ["QUEUED", "GENERATING", "READY"].includes(report.status)
      && report.contentJson?.referenceSourceFingerprint === sourceFingerprint);
    if (reused) return { report: reused, reused: true, taskId: undefined as string | undefined };
    const [creator] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, ctx.user.id)).limit(1);
    const document = referenceSchemeDocumentSchema.parse({ outputPolicy: "REFERENCE_SCHEME_V1", title: "参考方案报告", generatedAt: new Date().toISOString(),
      generatedByName: creator?.name?.trim() || "报告创建用户", sourceFingerprint, ...source });
    const [report] = await tx.insert(reports).values({ projectId: current.projectId, conversationId: current.id, reportType: "reference_scheme",
      contentJson: { title: document.title, summary: REFERENCE_SCHEME_NOTICE, risks: source.issues, referenceSourceFingerprint: sourceFingerprint },
      status: "QUEUED", createdById: ctx.user.id }).returning();
    await tx.insert(reportSnapshots).values({ reportId: report!.id, dataJson: document, generatedById: ctx.user.id });
    const [task] = await tx.insert(asyncTasks).values({ queueName: QUEUE_NAMES.REPORT_GENERATION, jobType: "generate_report", businessType: "report",
      businessId: report!.id, payload: { reportId: report!.id } }).returning();
    await writeAuditLog({ db: tx, request: ctx.request, actor: ctx.user, projectId: current.projectId ?? undefined,
      action: AUDIT_ACTIONS.REPORT_QUEUED, targetType: "report", targetId: report!.id,
      afterJson: { reportType: "reference_scheme", taskId: task!.id, sourceMessageId: source.sourceMessageId, sourceFingerprint, outputPolicy: "REFERENCE_SCHEME_V1",
        authorizationPolicy: ctx.domainDecision?.policyReason ?? "CURRENT_UI_REPORT_ACTION" } });
    return { report: report!, taskId: task!.id, reused: false };
  });
  if (!result.reused) await queueReportGeneration(ctx.app, { taskId: result.taskId!, reportId: result.report.id });
  const data = { reportId: result.report.id, taskId: result.taskId, status: result.report.status, reportType: "reference_scheme", referenceOnly: true, reused: result.reused };
  ctx.onEvent?.("report_queued", data);
  return toolOk(data, { summary: result.reused ? "这份资料已有参考方案报告，可以打开查看。它仍是参考资料，没有转成正式方案。"
    : `已按刚才查到的资料整理参考方案，正在生成PDF。${source.issues.length ? "原值和需要核对的具体问题会一起写进报告。" : "报告会保留来源和现有参数。"}这份用于沟通和核对，尚未确认为正式方案。` });
}
