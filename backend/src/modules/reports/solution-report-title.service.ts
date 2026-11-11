import type { FastifyInstance } from "fastify";
import type { AuthUser } from "../../shared/auth-user.js";
import { and, eq, isNull } from "drizzle-orm";
import { aiConversations, projects } from "../../db/schema.js";
import { NotFoundError } from "../../shared/errors.js";
import { loadActiveSolution } from "../ai/solution-state.service.js";
import { loadActiveTask } from "../selection/selection-task.service.js";
import { buildSolutionReportTitle } from "./solution-report-title.js";

/**
 * 给前端预填用的报告名称：生成报告前先把「按规则叫什么」算出来给客户看，
 * 客户想改就在输入框里改。规则只在后端一份，前端不重复实现。
 */
export async function suggestSolutionReportTitle(app: FastifyInstance, user: AuthUser, conversationId: string) {
  const [conversation] = await app.db.select({ id: aiConversations.id, userId: aiConversations.userId, projectId: aiConversations.projectId })
    .from(aiConversations).where(and(eq(aiConversations.id, conversationId), isNull(aiConversations.deletedAt))).limit(1);
  if (!conversation || (conversation.userId !== user.id && user.role !== "SUPER_ADMIN")) {
    throw new NotFoundError("AI 会话不存在或无权使用");
  }
  let projectName: string | null = null;
  if (conversation.projectId) {
    const [project] = await app.db.select({ name: projects.name }).from(projects)
      .where(and(eq(projects.id, conversation.projectId), isNull(projects.deletedAt))).limit(1);
    projectName = project?.name ?? null;
  }

  // 已确认方案优先：名字要和报告正文用同一份事实
  const state = await loadActiveSolution({ app, request: {} as never, user, conversation: { id: conversation.id, projectId: conversation.projectId } });
  if (state) {
    const payload = state.payload;
    const ids = payload.finalCandidateIds.length ? payload.finalCandidateIds : payload.selectedCandidateIds;
    const rows = payload.candidates.map(item => item.candidate);
    const candidates = ids.length ? rows.filter(candidate => ids.includes(candidate.candidateId)) : rows;
    const conditions = (payload.conditions ?? {}) as { regionCode?: string, buildingType?: string, applicationPart?: string };
    if (candidates.length || conditions.regionCode) {
      return { title: buildSolutionReportTitle({ projectName, regionCode: conditions.regionCode ?? null,
        buildingType: conditions.buildingType ?? null, applicationPart: conditions.applicationPart ?? null,
        systemNames: candidates.map(candidate => candidate.systemName) }) };
    }
  }

  // 还没进入方案工作区时，用选型任务里的条件凑一个
  const task = await loadActiveTask(app.db, user.id, conversation.id);
  const part = task?.parts.find(item => (item.systemScopeNames?.length ?? 0) > 0) ?? task?.parts[0];
  return { title: buildSolutionReportTitle({ projectName, regionCode: task?.task.regionCode ?? null,
    buildingType: task?.task.buildingType ?? null, applicationPart: part?.applicationPart ?? null,
    systemNames: part?.systemScopeNames ?? [] }) };
}
