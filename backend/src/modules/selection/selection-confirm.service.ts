import { and, eq, inArray } from "drizzle-orm";
import { catalogProducts, insulationSystems, reports, selectionComparisonSnapshots, selectionTaskSnapshots, selectionTasks, type SelectionTaskSnapshotPayload } from "../../db/schema.js";
import { BusinessError } from "../../shared/errors.js";
import { createReport } from "../reports/report-generation.service.js";
import { selectionComparisonDisclaimer } from "./selection-report-html.js";
import { loadActiveTask, selectionTaskDto, type SelectionTaskContext } from "./selection-task.service.js";

export async function confirmSelectionReport(ctx: SelectionTaskContext) {
  const active = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id);
  if (!active) throw new BusinessError("还没有选型任务");
  const dto = selectionTaskDto(active.task, active.parts);
  if (!dto.progress.canConfirm) {
    const blocking = dto.progress.nextMissingFields.find(item => item.blocking);
    throw new BusinessError(blocking?.reason ?? "选型条件还不能确认");
  }

  const [existing] = await ctx.app.db.select().from(selectionTaskSnapshots).where(and(
    eq(selectionTaskSnapshots.selectionTaskId, active.task.id),
    eq(selectionTaskSnapshots.revision, active.task.revision)
  )).limit(1);
  if (existing) return reuseReport(ctx, existing.id, existing.payload as Record<string, unknown>);

  const systemIds = [...new Set(active.parts.flatMap(part => part.systemScope ?? []))];
  const systems = systemIds.length
    ? await ctx.app.db.select({ id: insulationSystems.id, name: insulationSystems.name }).from(insulationSystems).where(inArray(insulationSystems.id, systemIds))
    : [];
  const systemNames = new Map(systems.map(item => [item.id, item.name]));
  const comparison = active.task.comparisonRequested ? await writeComparison(ctx, active.task.id, active.task.revision) : null;
  const payload: SelectionTaskSnapshotPayload = {
    schemaVersion: 2,
    taskRevision: active.task.revision,
    requirements: {
      regionCode: active.task.regionCode,
      regionName: active.task.regionName,
      regionResolution: active.task.regionResolution,
      buildingType: active.task.buildingType
    },
    parts: active.parts.map(part => {
      if (part.targetK == null) throw new BusinessError("部位目标 K 不完整");
      return {
        partId: part.id,
        applicationPart: part.applicationPart,
        targetK: part.targetK,
        targetKComparator: part.targetKComparator,
        targetKSource: part.targetKSource,
        systemId: part.systemScope?.[0] ?? "",
        systemName: systemNames.get(part.systemScope?.[0] ?? "") ?? "",
        calculationMode: part.calculationMode,
        solutionSnapshotId: part.solutionStateId ?? "",
        candidate: {},
        warnings: part.readiness === "NO_MATCH" ? ["该部位没有符合项"] : []
      };
    }),
    comparisonSnapshotId: comparison?.id ?? null,
    projectSnapshot: null
  };
  const contentJson: Record<string, unknown> = {
    ...payload,
    comparison: comparison
      ? { requested: true, rows: comparison.rows, disclaimer: comparison.disclaimer }
      : { requested: false, rows: [], disclaimer: null }
  };
  const [snapshot] = await ctx.app.db.insert(selectionTaskSnapshots).values({
    selectionTaskId: active.task.id,
    revision: active.task.revision,
    conversationId: ctx.conversation.id,
    userId: ctx.user.id,
    projectId: ctx.conversation.projectId,
    payload,
    comparisonSnapshotId: comparison?.id ?? null,
    confirmedBy: ctx.user.id
  }).returning();
  await ctx.app.db.update(selectionTasks).set({
    confirmedSnapshotId: snapshot!.id,
    status: "CONFIRMED",
    updatedAt: new Date()
  }).where(eq(selectionTasks.id, active.task.id));
  return queueFrozenReport(ctx, snapshot!.id, contentJson);
}

async function writeComparison(ctx: SelectionTaskContext, taskId: string, revision: number) {
  const products = await ctx.app.db.select({
    id: catalogProducts.id,
    name: catalogProducts.name,
    thermalConductivity: catalogProducts.thermalConductivity,
    lambdaMode: catalogProducts.lambdaMode,
    thicknessOptionsMm: catalogProducts.thicknessOptionsMm,
    specClass: catalogProducts.specClass,
    combustionGradeCode: catalogProducts.combustionGradeCode
  }).from(catalogProducts).where(and(
    eq(catalogProducts.publishStatus, "PUBLISHED"),
    eq(catalogProducts.status, "ACTIVE"),
    eq(catalogProducts.productCategory, "TRADITIONAL")
  )).limit(30);
  const { listCombustionGradeItems } = await import("../products/combustion-grade.js");
  const gradeItems = await listCombustionGradeItems(ctx.app.db);
  const gradeLabel = (code: string | null) => gradeItems.find(item => item.value === code)?.label ?? code ?? "未知";
  const rows = products.map(product => ({
    materialCode: product.id,
    materialName: product.name,
    lambdaText: product.thermalConductivity == null ? "未核验" : String(product.thermalConductivity),
    lambdaMode: product.lambdaMode,
    thicknessText: product.thicknessOptionsMm.length ? `${product.thicknessOptionsMm.join(" / ")} mm` : "未提供",
    thicknessRatioText: "厚度按产品配置的多个规格并列，不折算构造 K",
    materialGrade: product.specClass || "未提供",
    combustionGrade: gradeLabel(product.combustionGradeCode),
    evidenceLevel: "UNVERIFIED"
  }));
  const [created] = await ctx.app.db.insert(selectionComparisonSnapshots).values({
    selectionTaskId: taskId,
    revision,
    requested: true,
    rows,
    baseline: {},
    disclaimer: selectionComparisonDisclaimer,
    createdById: ctx.user.id
  }).returning();
  return created!;
}

async function reuseReport(ctx: SelectionTaskContext, snapshotId: string, payload: Record<string, unknown>) {
  const [report] = await ctx.app.db.select({ id: reports.id, status: reports.status }).from(reports)
    .where(eq(reports.selectionTaskSnapshotId, snapshotId)).limit(1);
  if (report) return { reportId: report.id, snapshotId, status: report.status, reused: true };
  return queueFrozenReport(ctx, snapshotId, payload);
}

async function queueFrozenReport(ctx: SelectionTaskContext, snapshotId: string, payload: Record<string, unknown>) {
  const queued = await createReport(ctx.app as import("fastify").FastifyInstance, ctx.request, ctx.user, {
    reportType: "vicp_selection",
    projectId: ctx.conversation.projectId,
    conversationId: ctx.conversation.id,
    contentJson: payload
  });
  await ctx.app.db.update(reports).set({ selectionTaskSnapshotId: snapshotId }).where(eq(reports.id, queued.reportId));
  return { ...queued, snapshotId, reused: false };
}
