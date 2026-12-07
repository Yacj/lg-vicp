import { messageChronology, notHidden } from "./message-chronology.js";
import { randomUUID } from "node:crypto";
import { loadActiveSolution, solutionDto } from "./solution-state.service.js";
import { hydrateMessageReferencePages } from "./ai-reference-pages.service.js";
import { generateObject, streamText, type LanguageModelUsage, type ModelMessage } from "ai";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { env } from "../../config/env.js";
import {
  aiConversations,
  aiMessageAttachments,
  aiMessageFeedbacks,
  aiMessageRegenerations,
  aiMessages,
  aiRetrievalLogs,
  aiScenes,
  files,
  projects,
  reportArtifacts,
  reportSources,
  reports,
  shareLinks,
  users,
  selectionTasks,
  taskParts
} from "../../db/schema.js";
import { AI_FEEDBACK_REACTIONS, AI_QUICK_PROMPT_POSITIONS, AI_SCENES, AUTH_CLIENTS, AUDIT_ACTIONS, CLIENT_APPS, SHARE_TARGET_TYPES } from "../../shared/constants.js";
import { AiError, toAiError } from "../../shared/ai-errors.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors.js";
import { canManageProject, canViewProject } from "../../shared/permissions.js";
import { getPagination, paginationQuerySchema } from "../../shared/pagination.js";
import { DEFAULT_CONTEXT_WINDOW, estimateTokens, buildSystemMessages, budgetHistory, formatInsulationSystemContext, formatThermalCapabilityContext, type ContextMessage } from "../../shared/prompt-assembly.js";
import { resolveAnswerContract } from "../../shared/ai-answer-contract.js";
import { getAiTaskRuntimePolicy, languageModelCallOptions, languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";
import { getPublishedInsulationSystem, listPublishedInsulationSystems } from "../construction/construction-read.service.js";
import { createNotification } from "../notifications/notification.service.js";
import { toAiSources } from "./ai-source.mapper.js";
import { formatVisionContext } from "./ai-vision.service.js";
import { ok } from "../../shared/response.js";
import { isAbortError, startSseStream, writeProgress, writeSse } from "./ai-sse.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import {
  activeGenerations,
  enforceAiRateLimit,
  failPendingGenerationMessage,
  releaseGenerationLock,
  requestStopGeneration,
  resolveProjectContext,
  streamConversationReply,
  type ActiveGeneration
} from "./ai-generation.service.js";
import { updateConversationSummary, getConversationTaskState } from "./ai-conversation-state.service.js";
import { refreshProjectMemoryFromConversation } from "./ai-project-memory.service.js";
import { assertAgentRunAccess, cancelAgentRunsForAssistantMessage, cancelRunningAgentRuns, getActiveAgentRun, getAgentRunById, toAgentRunDto } from "./ai-agent.service.js";
import { loadKnowledgeForGeneration } from "./ai-knowledge-load.js";
import { formatKnowledgeContext, runSearch, searchProjectKnowledge } from "../knowledge/knowledge.service.js";
import { KNOWLEDGE_PERMISSIONS } from "../../shared/knowledge-permissions.js";
import { requirePermission } from "../../shared/permission-guard.js";
import { clientAppForClient, requireClient } from "../../shared/client-guard.js";
import { formatComparisonRuleContext, loadApprovedComparisonRules, logComparisonRuleUsage } from "../comparison/material-compare.service.js";
import {
  createConcurrencyRelease,
  enforceAiQuota,
  getAiQuota,
  resolveSceneRuntime,
  type SceneRuntime
} from "./ai-runtime.service.js";
import { listClientQuickPrompts } from "./ai-quick-prompt.service.js";
import { resolveAiCapabilities } from "./ai-capability-router.js";
import { formatConversationTaskContext } from "./conversation-task.js";
import { loadAuthorizedProjectContext } from "../projects/authorized-project-context.js";
import { projectParamsSchema } from "../projects/project.schemas.js";

const sceneValues = [
  AI_SCENES.GENERAL_CHAT,
  AI_SCENES.PROJECT_DESIGN,
  AI_SCENES.MATERIAL_COMPARE,
  AI_SCENES.STANDARD_QA,
  AI_SCENES.REPORT_GENERATE,
  AI_SCENES.INFORMATION_EXTRACT
] as const;

const createConversationBodySchema = z.object({
  projectId: z.uuid("项目 ID 格式不正确").optional(),
  // 会话级保温体系：专业场景（非 general_chat）必选；general_chat 可不选
  insulationSystemId: z.uuid("保温体系 ID 格式不正确").nullable().optional(),
  clientApp: z.enum([CLIENT_APPS.PC_AI, CLIENT_APPS.B_ADMIN, CLIENT_APPS.C_APP]),
  scene: z.enum(sceneValues).default(AI_SCENES.GENERAL_CHAT),
  title: z.string().trim().max(120, "会话标题不能超过 120 个字符").optional(),
  reasoningMode: z.enum(["OFF", "ON"]).default("OFF")
});
const updateInsulationSystemBodySchema = z.object({
  insulationSystemId: z.uuid("保温体系 ID 格式不正确").nullable()
});
const conversationParamsSchema = z.object({ id: z.uuid("会话 ID 格式不正确") });
const conversationSettingsBodySchema = z.object({
  reasoningMode: z.enum(["OFF", "ON"])
});
const conversationListQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(120).optional(),
  projectId: z.uuid("项目 ID 格式不正确").optional(),
  clientApp: z.enum([CLIENT_APPS.PC_AI, CLIENT_APPS.B_ADMIN, CLIENT_APPS.C_APP]).optional(),
  pinned: z.stringbool().optional(),
  includeDeleted: z.stringbool().default(false)
});
const conversationUpdateBodySchema = z.object({
  title: z.string().trim().min(1, "会话标题不能为空").max(120, "会话标题不能超过 120 个字符")
});
const pinBodySchema = z.object({ pinned: z.boolean() });
const moveProjectBodySchema = z.object({ projectId: z.uuid("项目 ID 格式不正确").nullable() });
const sendMessageBodySchema = z.object({
  content: z.string().trim().max(20_000, "单条消息不能超过 20000 个字符").optional(),
  attachmentFileIds: z.array(z.uuid("图片文件 ID 格式不正确")).max(4, "单次最多发送 4 张图片").optional(),
  optionId: z.string().trim().min(1).max(120).optional(),
  optionIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  selectedIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  selectedProductIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  selectionKind: z.enum(["KNOWLEDGE_SOURCE", "REPORT_TYPE", "PRODUCT", "GENERIC"]).optional(),
  action: z.enum(["SELECT_PRODUCTS", "GENERATE_REPORT", "SELECT_KNOWLEDGE_SOURCES"]).optional(),
  candidateQueryRevision: z.number().int().positive().optional(),
  confirmAction: z.enum(["CONTINUE", "GENERATE_REPORT"]).optional()
}).refine((value) => Boolean(
  value.content?.trim()
  || value.optionId
  || (value.optionIds && value.optionIds.length > 0)
  || (value.selectedIds && value.selectedIds.length > 0)
  || (value.selectedProductIds && value.selectedProductIds.length > 0)
  || value.action
  || value.confirmAction
), "请输入消息、勾选选项或确认继续");
const messageParamsSchema = z.object({ id: z.uuid("AI 消息 ID 格式不正确") });
const feedbackBodySchema = z.object({
  reaction: z.enum([AI_FEEDBACK_REACTIONS.LIKE, AI_FEEDBACK_REACTIONS.DISLIKE]).nullable().optional(),
  reasonCode: z.string().trim().max(40, "原因编码不能超过 40 个字符").optional(),
  tags: z.array(z.string().trim().min(1, "反馈标签不能为空").max(40, "单个反馈标签不能超过 40 个字符"))
    .max(10, "反馈标签不能超过 10 个").default([]),
  content: z.string().trim().max(1000, "反馈内容不能超过 1000 个字符").nullable().optional(),
  clientApp: z.enum([CLIENT_APPS.PC_AI, CLIENT_APPS.B_ADMIN, CLIENT_APPS.C_APP]).optional()
});
const regenerateBodySchema = z.object({
  reason: z.string().trim().max(500, "重新生成原因不能超过 500 个字符").optional()
});
const updateSceneBodySchema = z.object({
  scene: z.enum(sceneValues)
});
const updateGroupBodySchema = z.object({
  groupId: z.string().trim().min(1, "分组名不能为空").max(80, "分组名不能超过 80 个字符").nullable()
});
const reportDraftBodySchema = z.object({
  reportType: z.enum(["energy_design", "design_note", "marketing_copy"]),
  requirements: z.string().trim().max(4000, "补充要求不能超过 4000 个字符").optional()
});
const reportDraftOutputSchema = z.object({
  title: z.string(),
  summary: z.string(),
  projectOverview: z.object({
    name: z.string(),
    region: z.string().nullable(),
    buildingType: z.string().nullable()
  }),
  sections: z.array(z.object({
    heading: z.string(),
    content: z.string(),
    citations: z.array(z.object({ sourceTitle: z.string(), page: z.number().int().positive().nullable() }))
  })),
  risks: z.array(z.string()),
  disclaimer: z.string()
});

async function findConversation(app: FastifyInstance, id: string) {
  const [conversation] = await app.db.select().from(aiConversations)
    .where(and(eq(aiConversations.id, id), eq(aiConversations.status, "active"))).limit(1);
  return conversation;
}

async function findConversationById(app: FastifyInstance, id: string) {
  const [conversation] = await app.db.select().from(aiConversations)
    .where(eq(aiConversations.id, id)).limit(1);
  return conversation;
}

function ensureConversationOwner(user: ReturnType<typeof getCurrentUser>, conversation: NonNullable<Awaited<ReturnType<typeof findConversation>>>) {
  if (user.role !== "SUPER_ADMIN" && conversation.userId !== user.id) {
    throw new NotFoundError("AI 会话不存在或无权查看");
  }
}

/** 专业场景（非 general_chat）在进入技术问答前必须选择保温体系 */
export function isProfessionalScene(scene: string): boolean {
  return scene !== AI_SCENES.GENERAL_CHAT;
}

/** 会话保温体系守卫（纯函数部分，便于测试）：专业场景缺失体系即拦截 */
export function assertInsulationSystemForScene(scene: string, insulationSystemId: string | null | undefined): void {
  if (isProfessionalScene(scene) && !insulationSystemId) {
    throw new AiError("AI_INSULATION_SYSTEM_REQUIRED");
  }
}

async function findAssistantMessageWithConversation(app: FastifyInstance, id: string) {
  const [row] = await app.db.select({ message: aiMessages, conversation: aiConversations })
    .from(aiMessages)
    .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
    .where(and(
      eq(aiMessages.id, id),
      eq(aiMessages.role, "ASSISTANT"),
      eq(aiConversations.status, "active")
    ))
    .limit(1);
  return row;
}

/**
 * 重新生成时定位对应的用户问题。
 * 用户消息与助手消息在同一事务插入，PostgreSQL now() 事务内稳定，created_at 会相同；
 * 不能用严格小于 created_at，否则会 404「未找到可用于重新生成的用户问题」。
 */
async function findUserQuestionForAssistant(
  app: FastifyInstance,
  conversationId: string,
  assistant: typeof aiMessages.$inferSelect
) {
  if (assistant.requestId) {
    const [paired] = await app.db.select().from(aiMessages)
      .where(and(
        eq(aiMessages.conversationId, conversationId),
        eq(aiMessages.role, "USER"),
        eq(aiMessages.status, "COMPLETED"),
        eq(aiMessages.requestId, assistant.requestId)
      ))
      .orderBy(...messageChronology("DESC"))
      .limit(1);
    if (paired) {
      return paired;
    }
  }

  const [lastUser] = await app.db.select().from(aiMessages)
    .where(and(
      eq(aiMessages.conversationId, conversationId),
      eq(aiMessages.role, "USER"),
      eq(aiMessages.status, "COMPLETED"),
      lte(aiMessages.createdAt, assistant.createdAt)
    ))
    .orderBy(...messageChronology("DESC"))
    .limit(1);
  return lastUser;
}

export async function aiRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();

  route.get("/quick-prompts", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "获取已启用的 AI 快捷提问（C 端只读，按展示位置）",
      querystring: z.object({
        position: z.enum([
          AI_QUICK_PROMPT_POSITIONS.AI_HOME,
          AI_QUICK_PROMPT_POSITIONS.PROJECT_AI
        ]).default(AI_QUICK_PROMPT_POSITIONS.AI_HOME)
      })
    }
  }, async (request) => {
    const items = await listClientQuickPrompts(app, request.query.position);
    return ok(request, { items });
  });

  route.post("/conversations", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "创建 AI 会话", body: createConversationBodySchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    if (request.body.clientApp !== clientAppForClient(user.clientType)) {
      throw new ForbiddenError("当前登录端不能创建其他来源的 AI 会话");
    }
    if (request.body.projectId) {
      const [project] = await app.db.select().from(projects).where(and(
        eq(projects.id, request.body.projectId), isNull(projects.deletedAt)
      )).limit(1);
      if (!project || !canViewProject(user, project)) throw new NotFoundError("项目不存在或无权查看");
      if (request.body.scene === AI_SCENES.REPORT_GENERATE && !canManageProject(user, project)) {
        throw new ForbiddenError("只有项目创建者或超级管理员可以生成项目报告");
      }
    }
    // 专业场景必须选择保温体系；填写时校验体系已发布生效
    assertInsulationSystemForScene(request.body.scene, request.body.insulationSystemId);
    if (request.body.insulationSystemId) {
      const system = await getPublishedInsulationSystem(app.db, request.body.insulationSystemId);
      if (!system) throw new NotFoundError("保温体系不存在或尚未发布");
    }

    const conversation = await app.db.transaction(async (tx) => {
      const [created] = await tx.insert(aiConversations).values({
        userId: user.id,
        projectId: request.body.projectId,
        insulationSystemId: request.body.insulationSystemId ?? null,
        clientApp: request.body.clientApp,
        scene: request.body.scene,
        title: request.body.title,
        reasoningMode: request.body.reasoningMode
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: request.body.projectId,
        action: AUDIT_ACTIONS.AI_CONVERSATION_CREATED,
        targetType: "ai_conversation", targetId: created!.id, afterJson: created
      });
      return created!;
    });
    if (request.body.projectId) {
      const previous = await app.db.select({ id: aiConversations.id }).from(aiConversations).where(and(
        eq(aiConversations.userId, user.id),
        eq(aiConversations.projectId, request.body.projectId),
        eq(aiConversations.status, "active")
      )).orderBy(desc(aiConversations.updatedAt)).limit(3);
      for (const row of previous) {
        if (row.id === conversation.id) continue;
        void updateConversationSummary(app, row.id, { force: true }).catch(() => undefined);
        void refreshProjectMemoryFromConversation(app, row.id, user, request).catch(() => undefined);
      }
    }
    return ok(request, { message: "AI 会话创建成功", conversation });
  });

  route.get("/conversations", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "获取我的 AI 会话列表", querystring: conversationListQuerySchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const { skip, take } = getPagination(request.query.page, request.query.pageSize);
    const keyword = request.query.keyword?.replace(/[\\%_]/g, (value) => `\\${value}`);
    const where = and(
      eq(aiConversations.userId, user.id),
      request.query.includeDeleted ? undefined : isNull(aiConversations.deletedAt),
      request.query.projectId ? eq(aiConversations.projectId, request.query.projectId) : undefined,
      request.query.clientApp ? eq(aiConversations.clientApp, request.query.clientApp) : undefined,
      request.query.pinned === undefined ? undefined : eq(aiConversations.isPinned, request.query.pinned),
      keyword ? or(ilike(aiConversations.title, `%${keyword}%`), ilike(projects.name, `%${keyword}%`)) : undefined
    );
    const [rows, [totalRow]] = await Promise.all([
      app.db.select({ conversation: aiConversations, project: { id: projects.id, name: projects.name } })
        .from(aiConversations)
        .leftJoin(projects, eq(projects.id, aiConversations.projectId))
        .where(where)
        .orderBy(desc(aiConversations.isPinned), desc(aiConversations.updatedAt))
        .offset(skip)
        .limit(take),
      app.db.select({ value: count() })
        .from(aiConversations)
        .leftJoin(projects, eq(projects.id, aiConversations.projectId))
        .where(where)
    ]);

    const conversationIds = rows.map((row) => row.conversation.id);
    const [messageStats, latestMessages] = conversationIds.length === 0
      ? [[], []]
      : await Promise.all([
        app.db.select({ conversationId: aiMessages.conversationId, messageCount: count() })
          .from(aiMessages)
          .where(inArray(aiMessages.conversationId, conversationIds))
          .groupBy(aiMessages.conversationId),
        app.db.select({
          id: aiMessages.id,
          conversationId: aiMessages.conversationId,
          role: aiMessages.role,
          status: aiMessages.status,
          content: aiMessages.content,
          createdAt: aiMessages.createdAt
        }).from(aiMessages)
          .where(and(
            inArray(aiMessages.conversationId, conversationIds),
            inArray(aiMessages.role, ["USER", "ASSISTANT"])
          ))
          .orderBy(...messageChronology("DESC"))
      ]);
    const statsMap = new Map(messageStats.map((item) => [item.conversationId, item.messageCount]));
    const latestMap = new Map<string, (typeof latestMessages)[number]>();
    for (const message of latestMessages) {
      if (!latestMap.has(message.conversationId)) latestMap.set(message.conversationId, message);
    }
    const items = rows.map(({ conversation, project }) => {
      const latest = latestMap.get(conversation.id);
      return {
        ...conversation,
        project: project?.id ? project : null,
        messageCount: statsMap.get(conversation.id) ?? 0,
        lastMessage: latest ? {
          id: latest.id,
          role: latest.role,
          status: latest.status,
          preview: latest.content.length > 160 ? `${latest.content.slice(0, 160)}...` : latest.content,
          createdAt: latest.createdAt
        } : null
      };
    });
    return ok(request, {
      items,
      total: totalRow?.value ?? 0,
      page: request.query.page,
      pageSize: request.query.pageSize
    });
  });

  route.get("/conversations/:id", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "获取 AI 会话和消息", params: conversationParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversationById(app, request.params.id);
    if (!conversation || conversation.deletedAt) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const messages = await app.db.select().from(aiMessages)
      .where(and(eq(aiMessages.conversationId, conversation.id), notHidden()))
      .orderBy(...messageChronology("ASC"));
    const messageIds = messages.map((message) => message.id);
    const attachmentRows = messageIds.length === 0 ? [] : await app.db.select({
      attachment: aiMessageAttachments,
      file: files
    }).from(aiMessageAttachments)
      .innerJoin(files, eq(files.id, aiMessageAttachments.fileId))
      .where(inArray(aiMessageAttachments.messageId, messageIds))
      .orderBy(asc(aiMessageAttachments.sortOrder));
    const assistantMessageIds = messages.filter((message) => message.role === "ASSISTANT").map((message) => message.id);
    const [retrievals, feedbacks, regenerations, conversationReports] = await Promise.all([
      app.db.select().from(aiRetrievalLogs).where(eq(aiRetrievalLogs.conversationId, conversation.id)).orderBy(asc(aiRetrievalLogs.createdAt)),
      app.db.select().from(aiMessageFeedbacks).where(eq(aiMessageFeedbacks.conversationId, conversation.id)).orderBy(desc(aiMessageFeedbacks.createdAt)),
      app.db.select().from(aiMessageRegenerations).where(eq(aiMessageRegenerations.conversationId, conversation.id)).orderBy(asc(aiMessageRegenerations.createdAt)),
      app.db.select().from(reports).where(and(eq(reports.conversationId, conversation.id), isNull(reports.deletedAt))).orderBy(desc(reports.createdAt))
    ]);
    const reportIds = conversationReports.map((report) => report.id);
    const artifactRows = reportIds.length === 0 ? [] : await app.db.select({ artifact: reportArtifacts, file: files })
      .from(reportArtifacts)
      .innerJoin(files, eq(files.id, reportArtifacts.fileId))
      .where(inArray(reportArtifacts.reportId, reportIds));
    const artifactIds = artifactRows.map((row) => row.artifact.id);
    const conversationShares = assistantMessageIds.length === 0 ? [] : await app.db.select().from(shareLinks)
      .where(and(eq(shareLinks.targetType, SHARE_TARGET_TYPES.AI_MESSAGES), inArray(shareLinks.targetId, assistantMessageIds)));
    const reportShareRows = reportIds.length === 0 ? [] : await app.db.select().from(shareLinks)
      .where(and(
        inArray(shareLinks.targetType, [SHARE_TARGET_TYPES.REPORT, SHARE_TARGET_TYPES.REPORT_ARTIFACT]),
        inArray(shareLinks.targetId, [...reportIds, ...artifactIds])
      ));
    const reportSourcesRows = reportIds.length === 0 ? [] : await app.db.select().from(reportSources)
      .where(inArray(reportSources.reportId, reportIds)).orderBy(asc(reportSources.sortOrder));
    const reportItems = conversationReports.map((report) => ({
      ...report,
      artifacts: artifactRows.filter((row) => row.artifact.reportId === report.id).map((row) => ({
        ...row.artifact,
        file: { id: row.file.id, originalName: row.file.originalName, mimeType: row.file.mimeType, sizeBytes: row.file.sizeBytes, status: row.file.status }
      })),
      sources: reportSourcesRows.filter((source) => source.reportId === report.id)
    }));
    const messageReferences = await hydrateMessageReferencePages(app, messages, conversation.projectId);
    const visibleMessages = messages.map((message) => ({
      id: message.id,
      conversationId: message.conversationId,
      userId: message.userId,
      role: message.role,
      status: message.status,
      content: message.content,
      referencePages: messageReferences.get(message.id) ?? [],
      // 对比表与思考链从 metadata 还原：历史回看要和当时看到的一致
      materialComparison: (message.metadata as { materialComparison?: unknown } | null)?.materialComparison ?? null,
      /** 停在「选系统」那一轮的选项卡选项（历史回看也要能重新点选） */
      systemChoices: (message.metadata as { systemChoices?: unknown } | null)?.systemChoices ?? null,
      processingSteps: (message.metadata as { processingSteps?: unknown[] } | null)?.processingSteps ?? [],
      reasoningMode: message.reasoningMode,
      model: message.model,
      durationMs: message.durationMs,
      startedAt: message.startedAt,
      finishedAt: message.finishedAt,
      stopReason: message.stopReason,
      createdAt: message.createdAt,
      attachments: attachmentRows.filter((row) => row.attachment.messageId === message.id).map((row) => ({
        id: row.attachment.id,
        fileId: row.file.id,
        attachmentType: row.attachment.attachmentType,
        sortOrder: row.attachment.sortOrder,
        visionStatus: row.attachment.visionStatus,
        semanticSummary: row.attachment.semanticSummary,
        file: {
          id: row.file.id,
          originalName: row.file.originalName,
          mimeType: row.file.mimeType,
          sizeBytes: row.file.sizeBytes,
          status: row.file.status
        }
      }))
    }));
    const activeAgentRun = await getActiveAgentRun(app, conversation.id);
    const currentSolution = user.clientType === "C_APP" || user.clientType === "PC_AI"
      ? await loadActiveSolution({ app, request, user, conversation }) : null;
    return ok(request, {
      conversation,
      solutionState: currentSolution ? solutionDto(currentSolution) : null,
      messages: visibleMessages,
      activeAgentRun: activeAgentRun ? toAgentRunDto(activeAgentRun) : null,
      processingSummary: {
        stages: [
          { stage: "analyzing", message: conversation.projectId ? "正在分析项目资料..." : "正在分析问题..." },
          ...(conversation.projectId ? [{ stage: "checking", message: "正在核对标准和计算结果..." }] : []),
          { stage: "composing", message: "正在整理回答..." }
        ],
        note: "这里展示回答依据和处理阶段，不展示模型原始思考链。"
      },
      retrievals,
      feedbacks,
      regenerations,
      reports: reportItems,
      shareLinks: [...conversationShares, ...reportShareRows]
    });
  });

  route.patch("/conversations/:id", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "重命名 AI 会话",
      params: conversationParamsSchema,
      body: conversationUpdateBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ title: request.body.title, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_RENAMED,
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { title: conversation.title }, afterJson: { title: row!.title }
      });
      return row!;
    });
    return ok(request, { message: "AI 会话重命名成功", conversation: updated });
  });

  route.put("/conversations/:id/pin", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "置顶或取消置顶 AI 会话",
      params: conversationParamsSchema,
      body: pinBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ isPinned: request.body.pinned, pinnedAt: request.body.pinned ? new Date() : null, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_PINNED,
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { isPinned: conversation.isPinned }, afterJson: { isPinned: row!.isPinned }
      });
      return row!;
    });
    return ok(request, { message: request.body.pinned ? "AI 会话已置顶" : "AI 会话已取消置顶", conversation: updated });
  });

  route.patch("/conversations/:id/project", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "移动 AI 会话到项目",
      params: conversationParamsSchema,
      body: moveProjectBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    let targetProject: typeof projects.$inferSelect | undefined;
    if (request.body.projectId) {
      const [project] = await app.db.select().from(projects).where(and(
        eq(projects.id, request.body.projectId), isNull(projects.deletedAt)
      )).limit(1);
      if (!project) throw new NotFoundError("目标项目不存在");
      if (!canManageProject(user, project)) throw new ForbiddenError("只能移动到自己可管理的项目");
      targetProject = project;
    }
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ projectId: request.body.projectId, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: request.body.projectId ?? conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_MOVED,
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { projectId: conversation.projectId },
        afterJson: { projectId: row!.projectId, projectName: targetProject?.name ?? null }
      });
      return row!;
    });
    return ok(request, { message: request.body.projectId ? "AI 会话已移动到项目" : "AI 会话已移出项目", conversation: updated });
  });

  route.delete("/conversations/:id", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "删除 AI 会话", params: conversationParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const [activeMessage] = await app.db.select({ id: aiMessages.id }).from(aiMessages)
      .where(and(
        eq(aiMessages.conversationId, conversation.id),
        inArray(aiMessages.status, ["PENDING", "STREAMING"])
      )).limit(1);
    if (activeMessage) throw new ConflictError("请先停止正在生成的 AI 回答，再删除会话");
    const deletedAt = new Date();
    await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations).set({
        status: "deleted", deletedAt, isPinned: false, updatedAt: deletedAt
      }).where(and(eq(aiConversations.id, conversation.id), eq(aiConversations.status, "active"))).returning();
      if (!row) throw new NotFoundError("AI 会话不存在或已经删除");
      const candidateShares = await tx.select({ id: shareLinks.id, snapshotJson: shareLinks.snapshotJson })
        .from(shareLinks).where(and(
          eq(shareLinks.targetType, SHARE_TARGET_TYPES.AI_MESSAGES),
          eq(shareLinks.enabled, true)
        ));
      const shareIds = candidateShares
        .filter((share) => share.snapshotJson.conversationId === conversation.id)
        .map((share) => share.id);
      if (shareIds.length > 0) {
        await tx.update(shareLinks).set({ enabled: false, updatedAt: deletedAt })
          .where(inArray(shareLinks.id, shareIds));
        for (const shareId of shareIds) {
          await writeAuditLog({
            db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
            action: AUDIT_ACTIONS.SHARE_LINK_DISABLED,
            targetType: "share_link", targetId: shareId,
            afterJson: { reason: "conversation_deleted" }
          });
        }
      }
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_DELETED,
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: conversation, afterJson: { status: "deleted", deletedAt }
      });
    });
    return ok(request, { message: "AI 会话已删除" });
  });

  route.post("/conversations/:id/restore", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "恢复 AI 会话", params: conversationParamsSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversationById(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    if (conversation.status !== "deleted" || !conversation.deletedAt) {
      throw new ConflictError("AI 会话当前不需要恢复");
    }
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations).set({
        status: "active", deletedAt: null, updatedAt: new Date()
      }).where(eq(aiConversations.id, conversation.id)).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_RESTORED,
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { status: conversation.status, deletedAt: conversation.deletedAt },
        afterJson: { status: row!.status, deletedAt: row!.deletedAt }
      });
      return row!;
    });
    return ok(request, { message: "AI 会话已恢复", conversation: updated });
  });

  route.patch("/conversations/:id/settings", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "修改当前 AI 会话设置",
      params: conversationParamsSchema,
      body: conversationSettingsBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);

    const resolved = await resolveSceneRuntime(app.db, conversation.scene, request.body.reasoningMode);
    void resolved;

    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ reasoningMode: request.body.reasoningMode, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx,
        request,
        actor: user,
        projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_CONVERSATION_REASONING_CHANGED,
        targetType: "ai_conversation",
        targetId: conversation.id,
        beforeJson: { reasoningMode: conversation.reasoningMode },
        afterJson: { reasoningMode: row!.reasoningMode }
      });
      return row!;
    });
    return ok(request, { message: "AI 会话深度思考设置已更新", conversation: updated });
  });

  // ---------------------------------------------------------------- 会话保温体系上下文

  route.get("/projects/:id/authorized-context", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / 项目"],
      summary: "读取授权项目上下文（authorizedProjectContext）",
      description:
        "安全只读 DTO：项目权限、部门范围与内容所有权均由 Backend 判定。"
        + "06 AI 对话工作线必须消费本接口，不得重新实现项目/部门权限判定。",
      params: projectParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await loadAuthorizedProjectContext({
      db: app.db,
      user,
      projectId: request.params.id
    }));
  });

  route.get("/context/insulation-systems", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "获取 C 端/PC AI 端可选保温体系（PUBLISHED 且生效中，不依赖后台 RBAC）"
    }
  }, async (request) => {
    getCurrentUser(request);
    const rows = await listPublishedInsulationSystems(app.db, {});
    // 同一编码多版本时取最高版本，避免重复选项
    const byCode = new Map<string, typeof rows[number]>();
    for (const row of rows) {
      const existing = byCode.get(row.code);
      if (!existing || row.version > existing.version) byCode.set(row.code, row);
    }
    const items = [...byCode.values()].map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      systemType: row.systemType,
      description: row.description
    }));
    return ok(request, { items });
  });

  route.patch("/conversations/:id/insulation-system", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "切换会话保温体系（会话级上下文，切换后历史消息不变）",
      params: conversationParamsSchema,
      body: updateInsulationSystemBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    let systemName: string | null = null;
    if (request.body.insulationSystemId) {
      const system = await getPublishedInsulationSystem(app.db, request.body.insulationSystemId);
      if (!system) throw new NotFoundError("保温体系不存在或尚未发布");
      systemName = system.name;
    }
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ insulationSystemId: request.body.insulationSystemId, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: "ai.conversation_insulation_system_changed",
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { insulationSystemId: conversation.insulationSystemId },
        afterJson: { insulationSystemId: row!.insulationSystemId, insulationSystemName: systemName }
      });
      return row!;
    });
    return ok(request, { message: "AI 会话保温体系已更新", conversation: updated });
  });

  route.post("/conversations/:id/end", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "结束 AI 会话并整理摘要与项目记忆",
      params: conversationParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const [updated] = await app.db.update(aiConversations).set({
      status: "ended",
      updatedAt: new Date()
    }).where(eq(aiConversations.id, conversation.id)).returning();
    await writeAuditLog({
      db: app.db, request, actor: user, projectId: conversation.projectId ?? undefined,
      action: AUDIT_ACTIONS.AI_CONVERSATION_ENDED,
      targetType: "ai_conversation", targetId: conversation.id
    });
    await updateConversationSummary(app, conversation.id, { force: true }).catch(() => undefined);
    if (conversation.projectId) {
      await refreshProjectMemoryFromConversation(app, conversation.id, user, request).catch(() => undefined);
    }
    return ok(request, { message: "AI 会话已结束", conversation: updated });
  });

  route.get("/conversations/:id/active-agent-run", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "获取会话当前 Agent Run（用于 SSE 断线恢复）",
      params: conversationParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversationById(app, request.params.id);
    if (!conversation || conversation.deletedAt) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const run = await getActiveAgentRun(app, conversation.id);
    return ok(request, { run: run ? toAgentRunDto(run) : null });
  });

  route.get("/agent-runs/:id", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "获取 Agent Run 详情",
      params: z.object({ id: z.uuid("任务 ID 格式不正确") })
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const run = await getAgentRunById(app, request.params.id);
    if (!run) throw new NotFoundError("Agent 任务不存在");
    await assertAgentRunAccess(app, user, run);
    return ok(request, { run: toAgentRunDto(run) });
  });

  route.post("/agent-runs/:id/resume", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "恢复等待用户输入的 Agent Run（SSE）",
      params: z.object({ id: z.uuid("任务 ID 格式不正确") }),
      body: z.object({
        content: z.string().trim().max(8000).optional(),
        optionId: z.string().trim().min(1).max(120).optional(),
        optionIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
        selectedIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
        selectedProductIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
        selectionKind: z.enum(["KNOWLEDGE_SOURCE", "REPORT_TYPE", "PRODUCT", "GENERIC"]).optional(),
        action: z.enum(["SELECT_PRODUCTS", "GENERATE_REPORT", "SELECT_KNOWLEDGE_SOURCES"]).optional(),
        candidateQueryRevision: z.number().int().positive().optional(),
        confirmAction: z.enum(["CONTINUE", "GENERATE_REPORT"]).optional()
      }).refine((value) => Boolean(
        value.content?.trim()
        || value.optionId
        || (value.optionIds && value.optionIds.length > 0)
        || (value.selectedIds && value.selectedIds.length > 0)
        || value.action
        || value.confirmAction
      ), "请选择选项或输入说明")
    }
  }, async (request, reply) => {
    const user = getCurrentUser(request);
    const run = await getAgentRunById(app, request.params.id);
    if (!run) throw new NotFoundError("Agent 任务不存在");
    const conversation = await assertAgentRunAccess(app, user, run);
    if (run.status !== "WAITING_USER_INPUT") {
      throw new AiError("AGENT_RUN_NOT_WAITING");
    }
    assertInsulationSystemForScene(conversation.scene, conversation.insulationSystemId);
    await streamConversationReply({
      app, request, reply, user, conversation,
      content: request.body.content?.trim()
        || (request.body.confirmAction === "GENERATE_REPORT" || request.body.action === "GENERATE_REPORT"
          ? "确认并生成报告"
          : request.body.selectedIds?.join(",") || request.body.optionIds?.join(",") || request.body.optionId || "确认选择"),
      optionId: request.body.optionId,
      optionIds: request.body.optionIds ?? request.body.selectedProductIds ?? request.body.selectedIds,
      selectedIds: request.body.selectedIds ?? request.body.optionIds ?? request.body.selectedProductIds,
      selectedProductIds: request.body.selectedProductIds ?? request.body.optionIds,
      selectionKind: request.body.selectionKind,
      action: request.body.action,
      candidateQueryRevision: request.body.candidateQueryRevision,
      confirmAction: request.body.confirmAction ?? (request.body.action === "GENERATE_REPORT" ? "GENERATE_REPORT" : undefined)
    });
  });

  route.post("/conversations/:id/messages", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "发送消息并以 SSE 接收 AI 回复",
      params: conversationParamsSchema,
      body: sendMessageBodySchema
    }
  }, async (request, reply) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    // 历史专业会话可能未选体系：发送专业消息前提示补选（不破坏 general_chat）
    assertInsulationSystemForScene(conversation.scene, conversation.insulationSystemId);
    await streamConversationReply({
      app,
      request,
      reply,
      user,
      conversation,
      content: request.body.content?.trim()
        || (request.body.confirmAction === "GENERATE_REPORT" || request.body.action === "GENERATE_REPORT"
          ? "确认并生成报告"
          : request.body.selectedIds?.join(",") || request.body.optionIds?.join(",") || request.body.selectedProductIds?.join(",") || request.body.optionId || "确认选择"),
      attachmentFileIds: request.body.attachmentFileIds,
      optionId: request.body.optionId,
      optionIds: request.body.optionIds ?? request.body.selectedProductIds ?? request.body.selectedIds,
      selectedIds: request.body.selectedIds ?? request.body.optionIds ?? request.body.selectedProductIds,
      selectedProductIds: request.body.selectedProductIds ?? request.body.optionIds,
      selectionKind: request.body.selectionKind,
      action: request.body.action,
      candidateQueryRevision: request.body.candidateQueryRevision,
      confirmAction: request.body.confirmAction ?? (request.body.action === "GENERATE_REPORT" ? "GENERATE_REPORT" : undefined)
    });
  });

  route.post("/messages/:id/stop", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "停止正在生成的 AI 回答",
      params: messageParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await findAssistantMessageWithConversation(app, request.params.id);
    if (!row) throw new NotFoundError("AI 回答不存在");
    ensureConversationOwner(user, row.conversation);
    if (row.message.status !== "PENDING" && row.message.status !== "STREAMING") {
      await cancelAgentRunsForAssistantMessage(app, row.message.id, "用户取消");
      throw new ConflictError("当前 AI 回答不在生成中");
    }
    await requestStopGeneration(app, row.message.id, row.conversation.id);
    return ok(request, { message: "已请求停止 AI 回答", messageId: row.message.id, status: "STOPPING" });
  });

  // ---------------------------------------------------------------- 知识检索问答（B 端检索测试页）

  const knowledgeQaBodySchema = z.object({
    query: z.string().trim().min(1, "请输入问题").max(500, "问题不能超过 500 个字符"),
    categoryId: z.uuid("分类 ID 格式不正确").optional(),
    docType: z.enum([
      "SPECIFICATION", "DETAIL_ATLAS", "STANDARD", "APPLICATION_GUIDE",
      "MATERIAL_COMPARISON", "COMPANY_PROFILE", "THERMAL_FORMULA", "OTHER"
    ]).optional(),
    region: z.string().trim().max(80).optional(),
    purpose: z.string().trim().max(50).optional(),
    limit: z.coerce.number().int().min(1).max(10).default(5),
    reasoningMode: z.enum(["OFF", "ON"]).default("OFF")
  });

  route.post("/knowledge-qa", {
    preHandler: [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN), requirePermission(KNOWLEDGE_PERMISSIONS.SEARCH_ANSWER)],
    schema: {
      tags: ["B端 / 知识检索问答"],
      summary: "检索知识库并以 SSE 返回 AI 回答（检索测试页，含引用标注）",
      body: knowledgeQaBodySchema
    }
  }, async (request, reply) => {
    const user = getCurrentUser(request);
    // 先执行真实检索（仅 PUBLISHED 版本 + ACTIVE 文档，与 /search 同一查询管线），
    // 检索结果注入提示词并随 done.sources 返回引用标注
    const chunks = await runSearch(app, request.body.query, {
      projectId: null,
      docType: request.body.docType,
      categoryId: request.body.categoryId,
      region: request.body.region,
      purpose: request.body.purpose,
      limit: request.body.limit
    });
    // 创建知识问答会话（B 端场景，标题取问题前 40 字），随后走标准生成链路
    const conversation = await app.db.transaction(async (tx) => {
      const [created] = await tx.insert(aiConversations).values({
        userId: user.id,
        projectId: null,
        clientApp: CLIENT_APPS.B_ADMIN,
        scene: AI_SCENES.KNOWLEDGE_QA,
        title: request.body.query.slice(0, 40),
        reasoningMode: request.body.reasoningMode
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user,
        action: AUDIT_ACTIONS.AI_CONVERSATION_CREATED,
        targetType: "ai_conversation", targetId: created!.id, afterJson: created
      });
      return created!;
    });
    await streamConversationReply({
      app,
      request,
      reply,
      user,
      conversation,
      content: request.body.query,
      knowledgeChunks: chunks
    });
  });

  route.put("/messages/:id/feedback", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "提交或更新 AI 回答点赞反馈",
      params: messageParamsSchema,
      body: feedbackBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const row = await findAssistantMessageWithConversation(app, request.params.id);
    if (!row) throw new NotFoundError("AI 回答不存在");
    ensureConversationOwner(user, row.conversation);
    if (row.message.status !== "COMPLETED") throw new ForbiddenError("只有已完成的 AI 回答可以反馈");

    const feedback = await app.db.transaction(async (tx) => {
      const [saved] = await tx.insert(aiMessageFeedbacks).values({
        messageId: row.message.id,
        conversationId: row.conversation.id,
        projectId: row.conversation.projectId,
        userId: user.id,
        reaction: request.body.reaction ?? null,
        reasonCode: request.body.reasonCode,
        tags: request.body.tags,
        content: request.body.content ?? null,
        clientApp: request.body.clientApp ?? row.conversation.clientApp
      }).onConflictDoUpdate({
        target: [aiMessageFeedbacks.messageId, aiMessageFeedbacks.userId],
        set: {
          reaction: request.body.reaction ?? null,
          reasonCode: request.body.reasonCode,
          tags: request.body.tags,
          content: request.body.content ?? null,
          clientApp: request.body.clientApp ?? row.conversation.clientApp,
          updatedAt: new Date()
        }
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: row.conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_MESSAGE_FEEDBACK_UPSERTED,
        targetType: "ai_message", targetId: row.message.id,
        afterJson: {
          feedbackId: saved!.id,
          reaction: saved!.reaction,
          tags: saved!.tags,
          hasContent: Boolean(saved!.content)
        }
      });
      return saved!;
    });

    // 反馈提醒闭环：点踩或带文字反馈时生成 B 端通知（尽力写入，失败不阻塞反馈保存）
    if (feedback.reaction === AI_FEEDBACK_REACTIONS.DISLIKE || feedback.content) {
      await createNotification(app, {
        type: "AI_FEEDBACK",
        title: feedback.reaction === AI_FEEDBACK_REACTIONS.DISLIKE ? "收到新的 AI 回答点踩反馈" : "收到新的 AI 回答文字反馈",
        content: feedback.content ?? null,
        targetType: "ai_message_feedback",
        targetId: feedback.id,
        projectId: feedback.projectId,
        createdById: user.id
      });
    }

    return ok(request, { message: "AI 回答反馈已保存", feedback });
  });

  route.post("/messages/:id/regenerate", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "重新生成一条 AI 回答并通过 SSE 返回",
      params: messageParamsSchema,
      body: regenerateBodySchema
    }
  }, async (request, reply) => {
    /**
     * 重新生成暂时关闭。
     * 它要同时满足「删掉这条之后的对话」和「条件回退到那一刻」，
     * 现有历史消息没有保存当轮条件快照，无法可靠回退，容易生成前后不一致的回答。
     * 等新对话都带上 selectionSnapshot 后再打开。
     */
    if (process.env.AI_REGENERATE_ENABLED !== "1") {
      throw new ConflictError("重新生成功能暂时关闭；如需重来，请新建一个对话");
    }
    const startedAt = Date.now();
    const requestId = request.id;
    const user = getCurrentUser(request);
    const row = await findAssistantMessageWithConversation(app, request.params.id);
    if (!row) throw new NotFoundError("AI 回答不存在");
    ensureConversationOwner(user, row.conversation);
    await enforceAiRateLimit(app, user.id);
    await enforceAiQuota(app, user);
    const releaseQuota = createConcurrencyRelease(app, user.id);
    let lockKey = "";
    let lockToken = "";
    let createdAssistantMessageId = "";
    try {

    if (row.conversation.projectId) {
      const [project] = await app.db.select().from(projects).where(and(
        eq(projects.id, row.conversation.projectId), isNull(projects.deletedAt)
      )).limit(1);
      if (!project || !canViewProject(user, project)) throw new NotFoundError("关联项目不存在或无权查看");
    }

    const [activeMessage] = await app.db.select({ id: aiMessages.id }).from(aiMessages)
      .where(and(
        eq(aiMessages.conversationId, row.conversation.id),
        inArray(aiMessages.status, ["PENDING", "STREAMING"])
      )).limit(1);
    if (activeMessage) throw new ConflictError("当前会话已有正在生成的 AI 回答");
    lockKey = `ai:conversation:${row.conversation.id}:generation`;
    lockToken = randomUUID();
    if (await app.redis.set(lockKey, lockToken, "EX", 900, "NX") !== "OK") {
      throw new ConflictError("当前会话已有正在生成的 AI 回答");
    }
    await cancelRunningAgentRuns(app, row.conversation.id, "被重新生成中止");

    const lastUserMessage = await findUserQuestionForAssistant(app, row.conversation.id, row.message);
    if (!lastUserMessage) {
      await releaseGenerationLock(app, lockKey, lockToken);
      throw new NotFoundError("未找到可用于重新生成的用户问题");
    }

    let runtime: SceneRuntime;
    try {
      runtime = await resolveSceneRuntime(app.db, row.conversation.scene, row.conversation.reasoningMode);
    } catch (error) {
      await releaseGenerationLock(app, lockKey, lockToken);
      throw error;
    }
    const [assistantMessage] = await app.db.insert(aiMessages).values({
      conversationId: row.conversation.id,
      role: "ASSISTANT",
      content: "",
      status: "PENDING",
      // 不复用原时间戳：后续对话已被隐藏，新回答自然落在末尾；复用反而会和原提问的时间戳打平、排序错位
      reasoningMode: row.conversation.reasoningMode,
      providerId: runtime.primary.providerId,
      provider: runtime.primary.providerName,
      modelId: runtime.primary.modelRef.id,
      model: runtime.primary.modelId,
      promptVersionId: runtime.promptVersionId,
      promptTemplateVersion: runtime.promptVersionNumber,
      requestId,
      metadata: {
        type: "regeneration",
        originalMessageId: row.message.id,
        reasoningMode: row.conversation.reasoningMode,
        reasoning: runtime.reasoning
      }
    }).returning();
    if (!assistantMessage) throw new Error("AI 消息创建失败");
    createdAssistantMessageId = assistantMessage.id;
    /**
     * 隐藏放在新回答建好之后：先隐藏再校验的话，一旦后续校验失败，
     * 这段对话就整段消失、又没有新回答，等于把客户内容弄丢了。
     */    /**
     * 重新生成 = 从这条回答处重来：
     * 这条回答本身和它之后的所有对话（含客户追问）都要消失，否则新答案会被追加到会话末尾，
     * 重新打开时就成了「旧问题配新答案」，也就是客户反馈的牛头不对马嘴。
     * 这里只做隐藏、不物理删除——report_sources 对消息是 RESTRICT，删了会连带报告出错。
     */
    /**
     * 按顺序取 ID，不按时间戳：同一轮问答的时间戳常常只差到毫秒，甚至完全相同，
     * 用 createdAt 比较会把客户那句提问一起吞掉（实测就出现过只剩一条回答）。
     */
    const ordered = await app.db.select({ id: aiMessages.id, role: aiMessages.role })
      .from(aiMessages)
      .where(and(eq(aiMessages.conversationId, row.conversation.id), notHidden()))
      .orderBy(...messageChronology("ASC"));
    const targetIndex = ordered.findIndex(item => item.id === row.message.id);
    const hiddenIds = (targetIndex >= 0
      ? ordered.slice(targetIndex).map(item => item.id)
      : [row.message.id]).filter(id => id !== assistantMessage.id);
    if (hiddenIds.length) {
      await app.db.update(aiMessages).set({
        metadata: sql`coalesce(${aiMessages.metadata}, '{}'::jsonb) || '{"hiddenFromList": true}'::jsonb`
      }).where(inArray(aiMessages.id, hiddenIds));
    }
    // 这一轮之后是否还有对话：有的话条件要回退，否则重算会带上下文的 K 和目标
    const hadLaterTurns = targetIndex >= 0 && ordered.slice(targetIndex + 1).length > 0;

    /**
     * 重算一个中间轮次时，选型条件要跟着回到那一刻。
     * 否则客户在这条之后改过的 K、换过的系统会继续生效，新答案就成了「用后面的条件回答前面的问题」。
     * 每条回答都留了当轮快照（selectionSnapshot），有就精确还原；没有就清空，让它重新问，绝不沿用后面的值。
     */
    if (hadLaterTurns) {
      const snapshot = (row.message.metadata as { selectionSnapshot?: {
        regionCode?: string | null, buildingType?: string | null,
        parts?: Array<{ applicationPart?: string, systemScope?: string[], systemScopeNames?: string[], targetK?: number | null, calculationMode?: string | null }>
      } } | null)?.selectionSnapshot;
      const [task] = await app.db.select().from(selectionTasks)
        .where(and(eq(selectionTasks.conversationId, row.conversation.id), eq(selectionTasks.active, true))).limit(1);
      if (task) {
        await app.db.update(selectionTasks).set({
          ...(snapshot?.regionCode ? { regionCode: snapshot.regionCode } : {}),
          ...(snapshot?.buildingType ? { buildingType: snapshot.buildingType as "PUBLIC" | "RESIDENTIAL" } : {}),
          revision: task.revision + 1,
          updatedAt: new Date()
        }).where(eq(selectionTasks.id, task.id));
        const snapshotPart = (part: string) => snapshot?.parts?.find(item => item.applicationPart === part);
        for (const part of snapshot?.parts ?? []) {
          if (!part.applicationPart) continue;
          await app.db.update(taskParts).set({
            systemScope: part.systemScope ?? [],
            systemScopeNames: part.systemScopeNames ?? [],
            targetK: part.targetK ?? null,
            calculationMode: (part.calculationMode ?? null) as "EQUIVALENT" | "LAYERED" | null
          }).where(and(eq(taskParts.taskId, task.id), eq(taskParts.applicationPart, part.applicationPart as "EXTERNAL_WALL" | "ROOF")));
        }
        if (!snapshot?.parts?.length) {
          // 没有快照：把 K/口径/系统清掉，避免沿用后面的条件
          await app.db.update(taskParts).set({
            systemScope: [], systemScopeNames: [], targetK: null, targetKSource: null, calculationMode: null
          }).where(eq(taskParts.taskId, task.id));
        }
        void snapshotPart;
      }
    }



    const capabilities = resolveAiCapabilities({
      message: lastUserMessage.content,
      projectId: row.conversation.projectId,
      conversationId: row.conversation.id,
      scene: row.conversation.scene
    });
    const { chunks, retrievalFailed } = await loadKnowledgeForGeneration({
      app,
      log: request.log,
      conversationId: row.conversation.id,
      messageId: assistantMessage.id,
      content: lastUserMessage.content,
      projectId: row.conversation.projectId,
      insulationSystemId: row.conversation.insulationSystemId ?? null,
      needSearch: capabilities.needKnowledgeSearch
    });

    const projectContext = row.conversation.projectId
      ? await resolveProjectContext(app, row.conversation.projectId)
      : null;
    const lastUserAttachments = await app.db.select({
      visionStatus: aiMessageAttachments.visionStatus,
      visionResultJson: aiMessageAttachments.visionResultJson
    }).from(aiMessageAttachments)
      .where(eq(aiMessageAttachments.messageId, lastUserMessage.id))
      .orderBy(asc(aiMessageAttachments.sortOrder));
    const storedVisionText = lastUserAttachments.find((item) => item.visionStatus === "SUCCEEDED"
      && item.visionResultJson && typeof item.visionResultJson.text === "string")
      ?.visionResultJson?.text;
    const visionContext = typeof storedVisionText === "string" && storedVisionText.trim()
      ? formatVisionContext(storedVisionText)
      : null;
    // 会话保温体系上下文（与正常生成链路共用同一上下文与 mapper）
    const insulationSystem = row.conversation.insulationSystemId
      ? await getPublishedInsulationSystem(app.db, row.conversation.insulationSystemId)
      : null;
    const comparisonRules = row.conversation.scene === AI_SCENES.MATERIAL_COMPARE || capabilities.needComparisonTool
      ? await loadApprovedComparisonRules(app, {})
      : [];
    const shouldInjectKnowledge = chunks.length > 0
      || retrievalFailed
      || (capabilities.needKnowledgeSearch && capabilities.explicitKnowledgeRequest);
    const taskState = await getConversationTaskState(app, row.conversation.id);
    const systemMessages = buildSystemMessages({
      scenePrompt: runtime.promptContent,
      projectContext,
      insulationSystemContext: insulationSystem
        ? formatInsulationSystemContext({ name: insulationSystem.name, code: insulationSystem.code, systemType: insulationSystem.systemType })
        : null,
      knowledgeContext: shouldInjectKnowledge ? formatKnowledgeContext(chunks, { retrievalFailed }) : null,
      ruleContext: comparisonRules.length > 0 ? formatComparisonRuleContext(comparisonRules) : null,
      thermalContext: capabilities.needThermalTool ? formatThermalCapabilityContext() : null,
      visionContext,
      taskContext: formatConversationTaskContext(taskState),
      answerContract: resolveAnswerContract({
        capabilities,
        message: lastUserMessage.content,
        lastReferenceLookup: taskState.lastReferenceLookup
      })
    });
    const system = systemMessages.map((message) => message.content).join("\n\n");

    const historyRows = await app.db.select({ role: aiMessages.role, content: aiMessages.content, id: aiMessages.id })
      .from(aiMessages).where(and(
        eq(aiMessages.conversationId, row.conversation.id),
        inArray(aiMessages.status, ["COMPLETED", "STOPPED"]),
        notHidden(),
        lt(aiMessages.createdAt, row.message.createdAt)
      )).orderBy(...messageChronology("DESC")).limit(200);
    const historyMessages: ContextMessage[] = historyRows.reverse()
      .filter((message) => (message.role === "USER" || message.role === "ASSISTANT")
        && message.id !== row.message.id && message.id !== assistantMessage.id)
      .map((message) => ({
        role: message.role === "USER" ? "user" as const : "assistant" as const,
        content: message.content
      }));
    const budgeted = budgetHistory({
      history: historyMessages,
      systemTokens: estimateTokens(system),
      userMessageTokens: estimateTokens(lastUserMessage.content),
      contextWindow: runtime.primary.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
      maxOutputTokens: getAiTaskRuntimePolicy("CHAT").maxOutputTokens
    });
    const messages: ModelMessage[] = [...budgeted, { role: "user", content: lastUserMessage.content }];

    const stopKey = `ai:message:${assistantMessage.id}:stop`;
    const generation: ActiveGeneration & { lockKey: string; lockToken: string; stopKey: string } = {
      controller: new AbortController(),
      conversationId: row.conversation.id,
      userId: user.id,
      stopRequested: false,
      lockKey,
      lockToken,
      stopKey
    };
    activeGenerations.set(assistantMessage.id, generation);
    let streamFinished = false;
    const onClientClose = () => {
      if (!streamFinished && !generation.stopRequested) {
        generation.stopRequested = true;
        generation.stopReason = "CLIENT_DISCONNECTED";
        generation.controller.abort();
      }
    };

    startSseStream(reply, request.id);
    writeSse(reply, "message", {
      messageId: assistantMessage.id,
      conversationId: row.conversation.id,
      originalMessageId: row.message.id,
      requestId
    });
    writeProgress(reply, "analyzing", row.conversation.projectId ? "正在分析项目资料..." : "正在分析问题...");
    request.raw.once("close", onClientClose);
    await app.db.update(aiMessages).set({ status: "STREAMING", startedAt: new Date() }).where(eq(aiMessages.id, assistantMessage.id));
    if (capabilities.needKnowledgeSearch) {
      writeProgress(reply, "checking", "正在核对检索资料和计算结果...");
    }
    writeProgress(reply, "composing", "正在整理回答...");

    let fullText = "";
    let streamUsage: LanguageModelUsage | undefined;
    let usedFallback = false;
    let originalFailedModel: string | null = null;

    const streamBody = async (modelConfig: typeof runtime.primary) => {
      const result = streamText({
        model: modelConfig.languageModel,
        system,
        messages,
        ...languageModelCallOptions("CHAT"),
        abortSignal: generation.controller.signal,
        providerOptions: runtime.providerOptions
      });
      let text = "";
      for await (const delta of result.textStream) {
        if (await app.redis.exists(stopKey) === 1) {
          generation.stopRequested = true;
          generation.stopReason = "USER";
          generation.controller.abort();
          const stopError = new Error("AI 回答已请求停止");
          stopError.name = "AbortError";
          throw stopError;
        }
        text += delta;
        fullText += delta;
        writeSse(reply, "delta", { text: delta });
      }
      streamUsage = await result.usage;
      return text;
    };

    try {
      await streamBody(runtime.primary);
    } catch (error) {
      if (isAbortError(error) || generation.stopRequested || fullText !== "" || !runtime.fallback) {
        throw error;
      }
      originalFailedModel = runtime.primary.modelId;
      request.log.warn({ messageId: assistantMessage.id, originalFailedModel, fallbackModel: runtime.fallback.modelId }, "主模型调用失败，尝试备用模型");
      await streamBody(runtime.fallback);
      usedFallback = true;
    }

    const actualModelId = usedFallback ? runtime.fallback!.modelId : runtime.primary.modelId;
    try {
      if (await app.redis.exists(stopKey) === 1) {
        generation.stopRequested = true;
        generation.stopReason = "USER";
        const stopError = new Error("AI 回答已请求停止");
        stopError.name = "AbortError";
        throw stopError;
      }

      const metadata = {
        type: "regeneration",
        originalMessageId: row.message.id,
        reasoningMode: row.conversation.reasoningMode,
        reasoning: runtime.reasoning,
        ...(usedFallback ? { fallbackUsed: true, originalFailedModel, actualModel: actualModelId } : {})
      };
      await app.db.transaction(async (tx) => {
      await tx.update(aiMessages).set({
        content: fullText,
        status: "COMPLETED",
        tokenInput: streamUsage?.inputTokens,
        tokenOutput: streamUsage?.outputTokens,
        reasoningTokens: streamUsage?.outputTokenDetails.reasoningTokens,
        durationMs: Date.now() - startedAt,
        finishedAt: new Date(),
        metadata
      }).where(eq(aiMessages.id, assistantMessage.id));
      await tx.insert(aiMessageRegenerations).values({
        conversationId: row.conversation.id,
        originalMessageId: row.message.id,
        regeneratedMessageId: assistantMessage.id,
        userId: user.id,
        reason: request.body.reason
      });
      await tx.update(aiConversations)
        .set({ updatedAt: new Date(), lastMessageAt: new Date() })
        .where(eq(aiConversations.id, row.conversation.id));
      await writeAuditLog({
        db: tx, request, actor: user, projectId: row.conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_MESSAGE_REGENERATED,
        targetType: "ai_message",
        targetId: assistantMessage.id,
        afterJson: {
          originalMessageId: row.message.id,
          model: actualModelId,
          retrievalCount: chunks.length,
          fallbackUsed: usedFallback
        }
      });
    });
    // 记录本次回答引用的材料对比规则（审计，含快照）
    if (comparisonRules.length > 0) {
      await logComparisonRuleUsage(app, user, {
        conversationId: row.conversation.id,
        messageId: assistantMessage.id,
        rules: comparisonRules
      });
    }
    streamFinished = true;
    writeProgress(reply, "completed", "回答整理完成");
    writeSse(reply, "done", {
      messageId: assistantMessage.id,
      originalMessageId: row.message.id,
      conversationId: row.conversation.id,
      finishReason: "COMPLETED",
      usage: {
        inputTokens: streamUsage?.inputTokens,
        outputTokens: streamUsage?.outputTokens,
        reasoningTokens: streamUsage?.outputTokenDetails.reasoningTokens
      },
      model: { id: actualModelId },
      promptVersion: { id: runtime.promptVersionId, version: runtime.promptVersionNumber },
      sources: toAiSources(chunks),
      latencyMs: Date.now() - startedAt
    });
    } catch (error) {
    const stopRequested = generation.stopRequested || (await app.redis.exists(stopKey).catch(() => 0)) === 1 || isAbortError(error);
    if (stopRequested) {
      request.log.info({ messageId: assistantMessage.id }, "AI 重新生成已停止");
      await app.db.transaction(async (tx) => {
        await tx.update(aiMessages).set({
          content: fullText,
          status: "STOPPED",
          stopReason: generation.stopReason ?? "USER",
          durationMs: Date.now() - startedAt,
          finishedAt: new Date(),
          metadata: {
            type: "regeneration",
            originalMessageId: row.message.id,
            reasoningMode: row.conversation.reasoningMode,
            reasoning: runtime.reasoning,
            ...(usedFallback ? { fallbackUsed: true, originalFailedModel, actualModel: actualModelId } : {})
          }
        }).where(eq(aiMessages.id, assistantMessage.id));
        await tx.insert(aiMessageRegenerations).values({
          conversationId: row.conversation.id,
          originalMessageId: row.message.id,
          regeneratedMessageId: assistantMessage.id,
          userId: user.id,
          reason: request.body.reason
        });
        await tx.update(aiConversations)
          .set({ updatedAt: new Date(), lastMessageAt: new Date() })
          .where(eq(aiConversations.id, row.conversation.id));
        await writeAuditLog({
          db: tx, request, actor: user, projectId: row.conversation.projectId ?? undefined,
          action: AUDIT_ACTIONS.AI_MESSAGE_STOPPED,
          targetType: "ai_message",
          targetId: assistantMessage.id,
          afterJson: { stopReason: generation.stopReason ?? "USER", contentLength: fullText.length }
        });
      });
      writeSse(reply, "stopped", {
        messageId: assistantMessage.id,
        partialContent: fullText,
        content: fullText,
        usage: streamUsage ? {
          inputTokens: streamUsage.inputTokens,
          outputTokens: streamUsage.outputTokens,
          reasoningTokens: streamUsage.outputTokenDetails.reasoningTokens
        } : undefined
      });
    } else {
      const aiError = error instanceof AiError ? error : toAiError(error);
      request.log.error({ err: error, requestId }, "AI 重新生成失败");
      await app.db.update(aiMessages).set({
        content: fullText,
        status: "FAILED",
        errorMessage: aiError.message,
        errorCode: aiError.code,
        requestId,
        durationMs: Date.now() - startedAt,
        finishedAt: new Date()
      }).where(eq(aiMessages.id, assistantMessage.id));
      writeSse(reply, "error", {
        code: aiError.code,
        message: aiError.message,
        requestId,
        retryable: aiError.retryable
      });
    }
  } finally {
    streamFinished = true;
    request.raw.off("close", onClientClose);
    activeGenerations.delete(assistantMessage.id);
    await releaseGenerationLock(app, lockKey, lockToken);
    await app.redis.del(stopKey);
    await releaseQuota();
    reply.raw.end();
  }
  } catch (error) {
    if (lockKey && lockToken) {
      await releaseGenerationLock(app, lockKey, lockToken);
    }
    await failPendingGenerationMessage(app, createdAssistantMessageId, error);
    await releaseQuota();
    throw error;
  }
  });


/**
 * 报告用的计算依据：把选型结果里的「逐层构造 + 厚度 + λ + 热阻 + K」摊平成文本。
 *
 * 之前报告只拿到会话摘要，模型只能复述对话，列不出推导过程，
 * 客户看到的就是「推荐了这套」，但不知道 K 是怎么算出来的。
 */
async function buildReportCalculationContext(app: FastifyInstance, conversationId: string): Promise<string> {
  const [row] = await app.db.select({ metadata: aiMessages.metadata }).from(aiMessages)
    .where(and(eq(aiMessages.conversationId, conversationId), eq(aiMessages.role, "ASSISTANT")))
    .orderBy(desc(aiMessages.createdAt)).limit(1);
  const pages = (row?.metadata as { referencePages?: unknown } | null)?.referencePages;
  if (!Array.isArray(pages) || !pages.length) return "";
  const lines: string[] = ["【选型与热工计算依据】（数据来自图集构造与实测档位，报告中的推导必须与此一致）"];
  for (const page of pages as Array<Record<string, unknown>>) {
    const renderModel = page.renderModel as { constructions?: Array<Record<string, unknown>> } | undefined;
    const label = String((page.page as { pageLabel?: string } | undefined)?.pageLabel ?? "");
    for (const construction of renderModel?.constructions ?? []) {
      const code = String(construction.constructionCode ?? "");
      const systemName = String(construction.systemName ?? "");
      const layers = Array.isArray(construction.layers) ? construction.layers as Array<Record<string, unknown>> : [];
      const options = Array.isArray(construction.options) ? construction.options as Array<Record<string, unknown>> : [];
      const chosen = options.filter(item => item.kValue != null).sort((a, b) => Number(b.thicknessMm) - Number(a.thicknessMm))[0];
      lines.push(`构造 ${code}${systemName ? `（${systemName}）` : ""}${label ? ` 参考第 ${label} 页` : ""}`);
      for (const layer of layers) {
        lines.push(`  - ${String(layer.name ?? "层")}：${layer.thicknessMm ?? "?"}mm，λ=${layer.lambda ?? "—"}，R=${layer.rValue ?? "—"}`);
      }
      if (chosen) {
        lines.push(`  - 保温层 ${chosen.thicknessMm}mm 时：总热阻 ${chosen.totalThermalResistance ?? "—"} (m²·K)/W，K=${chosen.kValue}`);
      }
    }
  }
  return lines.length > 2 ? `${lines.join("\n")}\n` : "";
}

  route.post("/conversations/:id/report-draft", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "根据 AI 会话生成结构化报告草稿",
      params: conversationParamsSchema,
      body: reportDraftBodySchema
    }
  }, async (request) => {
    const startedAt = Date.now();
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const project = conversation.projectId
      ? (await app.db.select().from(projects).where(and(
        eq(projects.id, conversation.projectId), isNull(projects.deletedAt)
      )).limit(1))[0] ?? null
      : null;
    if (conversation.projectId && (!project || !canManageProject(user, project))) {
      throw new NotFoundError("项目不存在或无权生成报告");
    }
    await enforceAiRateLimit(app, user.id);

    const runtime = await resolveSceneRuntime(app.db, AI_SCENES.REPORT_GENERATE, "OFF");
    const history = await app.db.select({ role: aiMessages.role, content: aiMessages.content })
      .from(aiMessages).where(and(
        eq(aiMessages.conversationId, conversation.id),
        eq(aiMessages.status, "COMPLETED")
      )).orderBy(...messageChronology("DESC")).limit(30);
    const knowledge = await searchProjectKnowledge(
      app,
      project?.id ?? null,
      request.body.requirements ?? history.map((item) => item.content).join(" ").slice(0, 500)
    );
    const context = formatKnowledgeContext(knowledge);
    const projectContext = conversation.projectId
      ? await resolveProjectContext(app, conversation.projectId)
      : null;
    const systemMessages = buildSystemMessages({ scenePrompt: runtime.promptContent, projectContext, knowledgeContext: context });
    const system = `${systemMessages.map((message) => message.content).join("\n\n")}\n\n请生成结构化中文报告草稿。所有技术结论必须来自提供的资料或明确标注“待专业人员复核”。`
      + `\n报告必须包含：1) 项目概况（地区、建筑类型、部位、选定系统、目标 K、计算口径）`
      + `；2) 规范依据（所依据的节能设计标准及限值出处）；`
      + `3) 传热系数推导（逐层列出材料、厚度、导热系数、热阻，并给出总热阻与 K 值的计算式）；`
      + `；4) 推荐结论（为什么是这一档，含厚度最省、构造可靠等理由）；`
      + `；5) 产品参数表（构造层、厚度、K 值、总热阻、防火等级、参考图集页码）。`
      + `若材料中包含与传统保温材料的对比数据，再加一节对比分析；没有对比数据就不要编造。`;
    const calculationContext = await buildReportCalculationContext(app, conversation.id).catch(() => "");
    const result = await generateObject({
      model: runtime.primary.languageModel,
      schema: reportDraftOutputSchema,
      system,
      prompt: `${project
        ? `项目：${project.name}\n地区：${project.region ?? "未填写"}\n建筑类型：${project.buildingType ?? "未填写"}`
        : "当前会话未关联项目，projectOverview.name 使用会话主题或“未关联项目”，不要编造项目参数。"
      }\n报告类型：${request.body.reportType}\n补充要求：${request.body.requirements ?? "无"}\n\n会话摘要材料：\n${history.reverse().map((item) => `${item.role}：${item.content}`).join("\n").slice(0, 12000)}\n\n${calculationContext}${context}`,
      ...languageModelSamplingOptions("REPORT"),
      abortSignal: AbortSignal.timeout(languageModelCallOptions("REPORT").timeout)
    });
    const usage = result.usage;

    const saved = await app.db.transaction(async (tx) => {
      const [message] = await tx.insert(aiMessages).values({
        conversationId: conversation.id,
        role: "ASSISTANT",
        status: "COMPLETED",
        content: JSON.stringify(result.object),
        providerId: runtime.primary.providerId,
        provider: runtime.primary.providerName,
        modelId: runtime.primary.modelRef.id,
        model: runtime.primary.modelId,
        promptVersionId: runtime.promptVersionId,
        promptTemplateVersion: runtime.promptVersionNumber,
        requestId: request.id,
        tokenInput: usage.inputTokens,
        tokenOutput: usage.outputTokens,
        durationMs: Date.now() - startedAt,
        metadata: { type: "report_draft", reportType: request.body.reportType }
      }).returning();
      const [report] = await tx.insert(reports).values({
        projectId: project?.id ?? null,
        conversationId: conversation.id,
        reportType: request.body.reportType,
        status: "DRAFT",
        contentJson: result.object,
        promptTemplateVersion: runtime.promptVersionNumber,
        createdById: user.id
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: project?.id,
        action: AUDIT_ACTIONS.REPORT_GENERATED, targetType: "report", targetId: report!.id,
        afterJson: { status: "DRAFT", messageId: message!.id, model: runtime.primary.modelId }
      });
      return { message: message!, report: report! };
    });
    return ok(request, {
      message: "AI 报告草稿生成成功",
      report: saved.report,
      draft: result.object,
      usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
    });
  });

  route.patch("/conversations/:id/scene", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "切换 AI 会话场景",
      params: conversationParamsSchema,
      body: updateSceneBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    if (request.body.scene === conversation.scene) {
      return ok(request, { message: "AI 会话场景未变化", conversation });
    }
    const [scene] = await app.db.select().from(aiScenes)
      .where(and(eq(aiScenes.code, request.body.scene), eq(aiScenes.enabled, true)))
      .limit(1);
    if (!scene) throw new ConflictError("目标场景未开放或不存在");
    if (scene.requireProject && !conversation.projectId) {
      throw new ConflictError("目标场景需要关联项目，请先为会话选择项目");
    }
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ scene: request.body.scene, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: "ai.conversation_scene_changed",
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { scene: conversation.scene }, afterJson: { scene: row!.scene }
      });
      return row!;
    });
    return ok(request, { message: "AI 会话场景已切换", conversation: updated });
  });

  route.put("/conversations/:id/group", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "移动 AI 会话到分组",
      params: conversationParamsSchema,
      body: updateGroupBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const conversation = await findConversation(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    ensureConversationOwner(user, conversation);
    const updated = await app.db.transaction(async (tx) => {
      const [row] = await tx.update(aiConversations)
        .set({ groupId: request.body.groupId, updatedAt: new Date() })
        .where(eq(aiConversations.id, conversation.id))
        .returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: "ai.conversation_group_changed",
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { groupId: conversation.groupId }, afterJson: { groupId: row!.groupId }
      });
      return row!;
    });
    return ok(request, { message: request.body.groupId ? "AI 会话已移动到分组" : "AI 会话已移出分组", conversation: updated });
  });

  route.delete("/conversations/:id/permanent", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["共用 / AI对话"],
      summary: "永久删除 AI 会话（仅超级管理员）",
      params: conversationParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    if (user.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超级管理员可以永久删除 AI 会话");
    const conversation = await findConversationById(app, request.params.id);
    if (!conversation) throw new NotFoundError("AI 会话不存在");
    const [activeMessage] = await app.db.select({ id: aiMessages.id }).from(aiMessages)
      .where(and(
        eq(aiMessages.conversationId, conversation.id),
        inArray(aiMessages.status, ["PENDING", "STREAMING"])
      )).limit(1);
    if (activeMessage) throw new ConflictError("请先停止正在生成的 AI 回答，再删除会话");
    await app.db.transaction(async (tx) => {
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: "ai.conversation_permanently_deleted",
        targetType: "ai_conversation", targetId: conversation.id,
        beforeJson: { title: conversation.title, scene: conversation.scene, messageCount: 0 }
      });
      await tx.delete(aiConversations).where(eq(aiConversations.id, conversation.id));
    });
    return ok(request, { message: "AI 会话已永久删除（含全部消息）" });
  });

  route.get("/quota", {
    preHandler: [app.authenticate],
    schema: { tags: ["共用 / AI对话"], summary: "查询当前用户 AI 使用额度" }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, { quota: await getAiQuota(app, user) });
  });
}
