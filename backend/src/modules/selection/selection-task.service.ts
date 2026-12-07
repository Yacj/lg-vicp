/**
 * 选型任务编排服务。
 *
 * 职责边界：
 * - 任务层只存「项目级条件 + 部位级条件」，**不复制候选 payload**；
 * - 每个部位对应一条 solution_states（候选/最终方案/确认仍由既有状态机负责）；
 * - 条件变化时按部位失效：把该部位的 solution_states 置为非 active 并断开引用，
 *   下次查询会为该部位新开一条状态，历史状态保留可审计。
 */
import { and, asc, eq } from "drizzle-orm";
import { aiConversations, regions, selectionTasks, solutionStates, taskParts, climateZones } from "../../db/schema.js";
import type { Database, DbExecutor } from "../../db/client.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { AppError, NotFoundError } from "../../shared/errors.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { assertSolutionAccess } from "../ai/solution-state.service.js";
import { computeTaskProgress, type SelectionPartProgressInput } from "./selection-task-progress.js";
import {
  emptySelectionTask,
  mergeSelectionPatch,
  type SelectionPartSnapshot,
  type SelectionTaskPatch,
  type SelectionTaskSnapshot
} from "./selection-part-merge.js";

type TaskRow = typeof selectionTasks.$inferSelect;
type PartRow = typeof taskParts.$inferSelect;

function selectionError(code: string, message: string): never {
  throw new AppError(code, message, 400, { errorCode: code });
}

function toSnapshot(task: TaskRow, parts: PartRow[]): SelectionTaskSnapshot {
  return {
    revision: task.revision,
    regionCode: task.regionCode,
    regionResolution: task.regionResolution,
    buildingType: task.buildingType,
    comparisonRequested: task.comparisonRequested,
    comparisonRevision: task.comparisonRevision,
    parts: parts.map(part => ({
      id: part.id,
      applicationPart: part.applicationPart,
      systemScope: part.systemScope ?? [],
      targetK: part.targetK,
      targetKComparator: part.targetKComparator,
      targetKSource: part.targetKSource,
      targetKNeedsRecheck: part.targetKNeedsRecheck,
      calculationMode: part.calculationMode,
      minThicknessMm: part.minThicknessMm,
      minThicknessExclusive: part.minThicknessExclusive,
      maxThicknessMm: part.maxThicknessMm,
      maxThicknessExclusive: part.maxThicknessExclusive,
      readiness: part.readiness
    }))
  };
}

function toPartProgress(part: PartRow): SelectionPartProgressInput {
  return {
    partId: part.id,
    applicationPart: part.applicationPart,
    systemScope: part.systemScope ?? [],
    // 系统名随条件一起透出：零命中提示、结果表头都要用，避免再反查虚拟 ID
    systemScopeNames: (part as { systemScopeNames?: string[] }).systemScopeNames ?? [],
    targetK: part.targetK,
    targetKSource: part.targetKSource,
    calculationMode: part.calculationMode,
    readiness: part.readiness,
    // 计算方法是否唯一由知识库侧决定，这里不猜；缺失时进度器只要求补 K
    modeCandidates: []
  };
}

export async function loadActiveTask(db: DbExecutor, userId: string, conversationId: string) {
  const [task] = await db.select().from(selectionTasks).where(and(
    eq(selectionTasks.conversationId, conversationId),
    eq(selectionTasks.userId, userId),
    eq(selectionTasks.active, true)
  )).limit(1);
  if (!task) return null;
  const parts = await db.select().from(taskParts).where(eq(taskParts.taskId, task.id))
    .orderBy(asc(taskParts.sortOrder), asc(taskParts.applicationPart));
  return { task, parts };
}

export function selectionTaskDto(task: TaskRow, parts: PartRow[]) {
  const progress = computeTaskProgress({
    regionResolution: task.regionResolution,
    buildingType: task.buildingType,
    parts: parts.map(toPartProgress),
    confirmed: Boolean(task.confirmedSnapshotId),
    comparisonDecided: task.comparisonRevision > 0
  });
  return {
    taskId: task.id,
    conversationId: task.conversationId,
    projectId: task.projectId,
    revision: task.revision,
    status: task.status,
    regionCode: task.regionCode,
    regionName: task.regionName,
    regionResolution: task.regionResolution,
    buildingType: task.buildingType,
    comparisonRequested: task.comparisonRequested,
    comparisonRevision: task.comparisonRevision,
    activePartId: task.activePartId,
    confirmedSnapshotId: task.confirmedSnapshotId,
    parts: parts.map(part => ({
      partId: part.id,
      applicationPart: part.applicationPart,
      systemScope: part.systemScope ?? [],
      systemScopeNames: part.systemScopeNames ?? [],
      targetK: part.targetK,
      targetKComparator: part.targetKComparator,
      targetKSource: part.targetKSource,
      targetKNeedsRecheck: part.targetKNeedsRecheck,
      calculationMode: part.calculationMode,
      /** 客户自提的厚度约束，前端与报告都要能读到 */
      minThicknessMm: part.minThicknessMm,
      minThicknessExclusive: part.minThicknessExclusive,
      maxThicknessMm: part.maxThicknessMm,
      maxThicknessExclusive: part.maxThicknessExclusive,
      readiness: part.readiness,
      invalidReason: part.invalidReason,
      solutionStateId: part.solutionStateId
    })),
    progress
  };
}

export type SelectionTaskContext = {
  // 事务入口只有完整 Database 才有；DbExecutor 是「事务内可用的子集」
  app: { db: Database };
  request: import("fastify").FastifyRequest;
  user: AuthUser;
  conversation: { id: string; projectId: string | null };
};

async function ensureTask(ctx: SelectionTaskContext, db: DbExecutor) {
  const existing = await loadActiveTask(db, ctx.user.id, ctx.conversation.id);
  if (existing) return existing;
  const [created] = await db.insert(selectionTasks).values({
    conversationId: ctx.conversation.id,
    userId: ctx.user.id,
    projectId: ctx.conversation.projectId,
    revision: emptySelectionTask().revision,
    status: "EDITING"
  }).returning();
  await writeAuditLog({
    db, request: ctx.request, actor: ctx.user,
    action: AUDIT_ACTIONS.MD_ENTITY_CREATED, targetType: "selection_task", targetId: created!.id,
    afterJson: { conversationId: ctx.conversation.id }
  });
  return { task: created!, parts: [] as PartRow[] };
}

/** 读取任务；不存在时返回 null（GET 允许为空，由前端决定是否开始） */
export async function getSelectionTask(ctx: SelectionTaskContext) {
  await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  const found = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id);
  return found ? selectionTaskDto(found.task, found.parts) : null;
}

export async function startSelectionTask(ctx: SelectionTaskContext) {
  return ctx.app.db.transaction(async (tx: DbExecutor) => {
    const { task, parts } = await ensureTask(ctx, tx);
    return selectionTaskDto(task, parts);
  });
}

/**
 * 应用一轮条件增量。
 * - expectedRevision 与当前不一致时明确报冲突，不回退、不静默覆盖；
 * - 失效部位的 solution_states 置为非 active，历史保留。
 */
export async function applySelectionTaskPatch(ctx: SelectionTaskContext, patch: SelectionTaskPatch, expectedRevision: number) {
  return ctx.app.db.transaction(async tx => {
    // 与会话级方案写路径共用同一把行锁，避免与候选刷新并发交错
    await tx.select({ id: aiConversations.id }).from(aiConversations).where(eq(aiConversations.id, ctx.conversation.id)).for("update");
    const { task, parts } = await ensureTask(ctx, tx);
    if (task.revision !== expectedRevision) {
      selectionError("SELECTION_REVISION_CONFLICT", "选型条件已被其他操作修改，请刷新后重试");
    }

    const before = toSnapshot(task, parts);
    const outcome = mergeSelectionPatch(before, patch);
    if (!outcome.changed) {
      // 幂等：条件没变就不写库、不升版本，只回当前状态
      return { ...selectionTaskDto(task, parts), invalidated: [], needsRecheck: [], warnings: [] };
    }

    const regionName = patch.regionCode !== undefined
      ? (patch.regionCode ? await lookupRegionName(tx, patch.regionCode) : null)
      : task.regionName;

    const [updatedTask] = await tx.update(selectionTasks).set({
      revision: outcome.next.revision,
      regionCode: outcome.next.regionCode,
      regionName,
      regionResolution: outcome.next.regionResolution,
      buildingType: outcome.next.buildingType,
      comparisonRequested: outcome.next.comparisonRequested,
      comparisonRevision: outcome.next.comparisonRevision,
      updatedAt: new Date()
    }).where(and(eq(selectionTasks.id, task.id), eq(selectionTasks.revision, task.revision))).returning();
    if (!updatedTask) selectionError("SELECTION_REVISION_CONFLICT", "选型条件已被其他操作修改，请刷新后重试");

    // ---- 部位增删改
    const removed = parts.filter(part => !outcome.next.parts.some(next => next.id === part.id));
    for (const part of removed) {
      if (part.solutionStateId) await deactivateSolutionState(tx, part.solutionStateId);
      await tx.delete(taskParts).where(eq(taskParts.id, part.id));
    }

    const invalidatedIds = new Set(outcome.invalidated.map(item => item.partId));
    for (const [index, next] of outcome.next.parts.entries()) {
      const existing = parts.find(part => part.id === next.id);
      const invalidReason = outcome.invalidated.find(item => item.partId === next.id)?.reason ?? null;
      if (!existing) {
        await tx.insert(taskParts).values({
          id: next.id,
          taskId: task.id,
          applicationPart: next.applicationPart,
          systemScope: next.systemScope,
          systemScopeNames: next.systemScopeNames ?? [],
          targetK: next.targetK,
          targetKComparator: next.targetKComparator,
          targetKSource: next.targetKSource,
          targetKNeedsRecheck: next.targetKNeedsRecheck,
          calculationMode: next.calculationMode,
          minThicknessMm: next.minThicknessMm ?? null,
          minThicknessExclusive: Boolean(next.minThicknessExclusive),
          maxThicknessMm: next.maxThicknessMm ?? null,
          maxThicknessExclusive: Boolean(next.maxThicknessExclusive),
          readiness: next.readiness,
          sortOrder: index
        });
        continue;
      }
      const shouldInvalidate = invalidatedIds.has(next.id);
      const hadConclusion = Boolean(existing.solutionStateId)
        || existing.readiness === "READY"
        || existing.readiness === "NO_MATCH";
      if (shouldInvalidate && existing.solutionStateId) await deactivateSolutionState(tx, existing.solutionStateId);
      // 第一次把条件写齐时还没有推荐，不能标成「推荐已失效」，否则重新查询也不会把部位收回。
      const nextReadiness = shouldInvalidate && hadConclusion ? "INVALIDATED" : next.readiness;
      await tx.update(taskParts).set({
        systemScope: next.systemScope,
        systemScopeNames: next.systemScopeNames ?? existing.systemScopeNames ?? [],
        targetK: next.targetK,
        targetKComparator: next.targetKComparator,
        targetKSource: next.targetKSource,
        targetKNeedsRecheck: next.targetKNeedsRecheck,
        calculationMode: next.calculationMode,
        minThicknessMm: next.minThicknessMm ?? null,
        minThicknessExclusive: Boolean(next.minThicknessExclusive),
        maxThicknessMm: next.maxThicknessMm ?? null,
        maxThicknessExclusive: Boolean(next.maxThicknessExclusive),
        readiness: nextReadiness,
        // 仍是失效态就保留原因；一旦回到非失效态，原因必须清掉，避免「标记失效却无原因」
        invalidReason: nextReadiness === "INVALIDATED" ? (invalidReason ?? existing.invalidReason) : null,
        // 失效后断开引用：下次查询为该部位新开一条状态
        solutionStateId: shouldInvalidate ? null : existing.solutionStateId,
        sortOrder: index,
        updatedAt: new Date()
      }).where(eq(taskParts.id, next.id));
    }

    const freshParts = await tx.select().from(taskParts).where(eq(taskParts.taskId, task.id))
      .orderBy(asc(taskParts.sortOrder), asc(taskParts.applicationPart));

    await writeAuditLog({
      db: tx, request: ctx.request, actor: ctx.user,
      action: AUDIT_ACTIONS.MD_ENTITY_UPDATED, targetType: "selection_task", targetId: task.id,
      beforeJson: { revision: before.revision, regionCode: before.regionCode, buildingType: before.buildingType },
      afterJson: {
        revision: outcome.next.revision,
        regionCode: outcome.next.regionCode,
        buildingType: outcome.next.buildingType,
        invalidated: outcome.invalidated.map(item => ({ part: item.applicationPart, code: item.code }))
      }
    });

    return {
      ...selectionTaskDto(updatedTask, freshParts),
      invalidated: outcome.invalidated,
      needsRecheck: outcome.needsRecheck,
      warnings: outcome.warnings
    };
  });
}

/** 设置当前聚焦部位；不属于条件变更，不升 revision */
export async function setActivePart(ctx: SelectionTaskContext, partId: string) {
  return ctx.app.db.transaction(async tx => {
    const { task, parts } = await ensureTask(ctx, tx);
    const target = parts.find(part => part.id === partId);
    if (!target) throw new NotFoundError("部位不存在或不属于当前选型任务");
    const [updated] = await tx.update(selectionTasks).set({ activePartId: partId, updatedAt: new Date() })
      .where(eq(selectionTasks.id, task.id)).returning();
    return selectionTaskDto(updated!, parts);
  });
}

async function lookupRegionName(db: DbExecutor, code: string) {
  // 把热工分区一起带出来：客户必须看到「杭州属夏热冬冷地区」，否则不知道 K 限值从哪来
  const [row] = await db.select({ name: regions.name, zone: climateZones.name, level1: climateZones.levelOneName })
    .from(regions)
    .leftJoin(climateZones, eq(climateZones.code, regions.climateZoneCode))
    .where(eq(regions.code, code)).limit(1);
  if (!row?.name) return null;
  return row.zone ? `${row.name}（${row.zone}）` : row.name;
}

async function deactivateSolutionState(db: DbExecutor, solutionStateId: string) {
  await db.update(solutionStates).set({ active: false, updatedAt: new Date() }).where(eq(solutionStates.id, solutionStateId));
}

export type { SelectionPartSnapshot };
