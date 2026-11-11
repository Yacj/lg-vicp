import { solutionSelectionSummary } from "./solution-selection-summary.js";
import { reportNextStep } from "./report-next-step.js";
import { renderReferenceDataConflict } from "../../shared/reference-data-conflict.js";
import { resolveDomainTurn } from "./ai-domain-turn-decision.service.js";
import { absorbCustomerSelection, applySelectionDeltaTurn, type AbsorbSelectionResult } from "../selection/selection-turn.service.js";
import { loadActiveTask } from "../selection/selection-task.service.js";
import { querySolutionCandidates } from "./solution-candidate-query.service.js";
import { solutionUnchangedAnswer } from "./solution-unchanged-answer.js";
import { explainReadOnlyReferenceAvailability } from "./read-only-reference-availability.service.js";
import { readProductParameters } from "./product-parameter-read.service.js";
import { isReferenceRead } from "./ai-domain-turn-decision.js";
import { targetedDomainFallback } from "./ai-domain-policy.js";
import { resolveStructuredReferenceQuery } from "./structured-reference-query.js";
import { resolveSolutionAdvice, emitSolutionAdvice } from "./solution-advice.service.js";
import { generateCustomerAdvice, canOfferCustomerHelp } from "./customer-advice-narrative.js";
import { guideUnclearReply, resistanceDialogueTurn } from "./domain-clarification.js";
import { loadAdviceBusinessContext } from "./solution-advice-context.service.js";
import { advanceAdviceBusinessContext, invalidateAdviceOnTopicChange } from "./solution-advice-context.js";
/**
 * AI 对话生成共享服务：敏感词围栏 → 限流/配额 → 生成锁 → 场景运行时解析 →
 * 消息落库 → 知识检索注入 → 提示词组装 → SSE 流式生成（主/备用模型降级）→ 审计与引用出参。
 * 发送消息（/conversations/:id/messages）与知识问答（/knowledge-qa）共用。
 * 未传入 knowledgeChunks 时由能力路由决定是否检索已发布知识库，不再依赖用户选择 scene。
 */
import { randomUUID } from "node:crypto";
import { loadActiveSolution, actOnSolution, solutionDto, isEditableSolution, solutionPayloadFromLookup, activateSolutionFromLastLookup, startSolution } from "./solution-state.service.js";
import { publishCandidateResult, candidateResultDto } from "./candidate-result.service.js";
import { solutionComparisonText } from "./solution-selection.js";
import { parseSolutionAction } from "./solution-action-semantic.service.js";
import { AppError } from "../../shared/errors.js";
import { KNOWLEDGE_PAGE_REFERENCE_INSTRUCTIONS, KnowledgeReferenceCitationStream, type KnowledgeTestReferenceContext } from "../knowledge/knowledge-test-reference.js";
import { loadPublishedKnowledgeReferences, persistMessageReferencePages } from "./ai-reference-pages.service.js";
import { loadUnifiedReferencePages } from "./unified-reference-query.service.js";
import { currentConfirmedPageLookup } from "./confirmed-page-lookup-state.js";
import { storeReferencePageBlocks, type ReferencePageBlock } from "./reference-page.js";
import { generateObject, streamText, type LanguageModelUsage, type ModelMessage } from "ai";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { env } from "../../config/env.js";
import { aiAgentRuns, aiConversations, aiMessageAttachments, aiMessages, constructionSchemes, projects, thermalReferenceRows, thermalStandardLimits } from "../../db/schema.js";
import { AI_SCENES, AUDIT_ACTIONS } from "../../shared/constants.js";
import { AiError, toAiError } from "../../shared/ai-errors.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { ConflictError, NotFoundError, TooManyRequestsError } from "../../shared/errors.js";
import { canViewProject } from "../../shared/permissions.js";
import { formatInsulationSystemContext, formatThermalCapabilityContext } from "../../shared/prompt-assembly.js";
import { isReferenceLookupIntent, isThermalComplianceIntent, resolveAnswerContract } from "../../shared/ai-answer-contract.js";
import { VICP_BASELINE } from "../../shared/traditional-materials.js";
import { buildMaterialComparisonPayload, loadTraditionalMaterials, resolveFixedResistance } from "../comparison/material-comparison.service.js";
import { isAbortError, startSseStream, writeProgress, writeSse } from "./ai-sse.js";
import { createProcessingProgress } from "./ai-processing-progress.js";
import { checkContentFiltered } from "./ai-content-filter.service.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { formatKnowledgeContext, type WikiHit } from "../knowledge/knowledge.service.js";
import { getPublishedInsulationSystem } from "../construction/construction-read.service.js";
import { toAiSources } from "./ai-source.mapper.js";
import { formatComparisonRuleContext, loadApprovedComparisonRules, logComparisonRuleUsage } from "../comparison/material-compare.service.js";
import { createConcurrencyRelease, enforceAiQuota, resolveSceneRuntime, type SceneRuntime } from "./ai-runtime.service.js";
import { languageModelCallOptions } from "../ai-config/ai-task-runtime-policy.js";
import { loadKnowledgeForGeneration } from "./ai-knowledge-load.js";
import { normalizeAllowedToolNames, resolveAiCapabilities, selectAllowedToolNames } from "./ai-capability-router.js";
import { resolveReferenceQueryWithoutAgent } from "./reference-query.service.js";
import { resolveReferenceFactRead } from "./reference-fact-read.service.js";
import { renderAllowedFactsForModel, validateAnswerFacts } from "./thermal-answer-validation.js";
import { resolveProjectContext } from "./ai-project-profile.js";
import { buildAiContext } from "./ai-context-builder.js";
import {
  cancelAgentRunsForAssistantMessage,
  cancelRunningAgentRuns,
  createAgentRun,
  failAgentRun,
  getActiveAgentRun,
  parseAgentRunState,
  prepareResumeState,
  resolveAgentModel,
  runAgentLoop
} from "./ai-agent.service.js";
import { scheduleConversationMaintenance, updateConversationSummary, getConversationTaskState, saveConversationTaskState } from "./ai-conversation-state.service.js";
import { recordSolutionChoiceDecision, refreshProjectMemoryFromConversation } from "./ai-project-memory.service.js";
import {
  formatConversationTaskContext,
  resolveConversationTask,
  type ConversationUiAction
} from "./conversation-task.js";
import { confirmComparisonAndGenerateReport, createReportContextSnapshot } from "./report-context-snapshot.service.js";
import { createReport } from "../reports/report-generation.service.js";
import { hasReportAuthorization, hasReferenceReportAuthorization, isSolutionReportRequest, isCurrentReportUiAction } from "./report-authorization.js";
import { generateConfirmedSolutionReport } from "./solution-report.service.js";
import { generateReferenceSchemeReport, preferCurrentReadingReport } from "./reference-scheme-report.service.js";
import { generateSolutionSchemeReport } from "./solution-scheme-report.service.js";
import { prepareReferenceSchemeAnswer } from "./reference-scheme-source.service.js";
import { resolveProductConsultation } from "./product-read.service.js";
import { pendingNeedForAnswer } from "./query-need.js";
import { formatProductAnswerInstructions, planProductAnswer } from "./product-answer.js";
import { readProductParameterExplanation } from "./product-parameter-explanation.js";
import { readComplianceExplanation } from "./compliance-explanation.service.js";
import { explainCandidateAvailability } from "./candidate-availability.service.js";
import { generateProductNarrative } from "./product-narrative.js";
import { generateReferenceQueryNarrative } from "./reference-query-narrative.js";
import { describeReferenceAdjustment } from "./reference-adjustment.js";
import { isComparisonSelectionWait } from "./agent-choice.js";
import type { ComparisonContext, ProductComparisonResult } from "./compare-product.js";
import {
  describeChatImages,
  formatVisionContext,
  validateChatImageAttachments,
  visionResultPayload,
  type VisionContext
} from "./ai-vision.service.js";

/**
 * 选型表格（参考页 / 候选档位）能不能推给前端，必须和「能不能落库」用同一条判断。
 * 以前两处各写各的：落库跳过了，推送没跳过，于是同一个回答「刚生成」有表、
 * 「从历史记录进来」没表，客户以为历史记录丢了东西。
 */
export function shouldPushSelectionTables(input: { hasPayload: boolean, storedComparison: unknown, reportQueued: boolean }) {
  return input.hasPayload && !input.storedComparison && !input.reportQueued;
}

/**
 * 客户是不是在要报告。分三类说法，缺一类就会出现「说了要报告，系统又推荐一遍」：
 *   1. 动手型：出报告 / 生成一份报告 / 做份方案报告；
 *   2. 观看型：给我看看报告 / 报告看一下 / 想看看报告；
 *   3. 承接型：上一轮我问过「要现在出方案报告吗」，客户先应一声再说要报告（「行 给我看看报告」）。
 * 第三类里客户往往把「行」和「给我看看报告」写在一句里，只判整句是不是「行」会漏掉。
 */
export function isExplicitReportRequest(message: string) {
  const text = String(message ?? "").trim();
  if (!text) return false;
  // 明确不要报告时一律不算：客户刚说「先不用报告」，不能反过来给他生成一份
  if (/不(用|要|需要|急).{0,4}报告|别.{0,4}报告|报告.{0,4}(先|别|不用)/.test(text)) return false;
  const direct = /(生成|出|做|整理成|弄|来|给)(一?份|个)?(正式|方案)?报告|报告吧|报告发我|出个报告/.test(text);
  if (direct) return true;
  // 观看型：看看报告 / 看下报告 / 报告看一下 / 报告给我；「报告里/中的…」是在问内容，不是要生成
  const viewing = /看(看|一下|下)?\s*报告|报告.{0,3}(看|读|发|给)/.test(text);
  if (viewing && !/报告(里|中|上|的)/.test(text)) return true;
  // 承接型：先应一声（行/好/可以），再说要看报告
  const leadIn = /^\s*(可以|行|好|好的|嗯|要|需要|那就|那)\s*[，,。！!、\s]*/.test(text);
  return leadIn && /报告/.test(text) && !/报告(里|中|上|的)/.test(text);
}

function isProductComparisonResult(value: unknown): value is ProductComparisonResult {
  return Boolean(value && typeof value === "object"
    && Array.isArray((value as ProductComparisonResult).products)
    && Array.isArray((value as ProductComparisonResult).dimensions));
}

function asComparisonContext(
  value: Record<string, unknown> | undefined,
  fallback: ProductComparisonResult,
  conversationId: string,
  projectId?: string | null,
  userGoal?: string
): ComparisonContext {
  if (value && Array.isArray(value.productIds) && Array.isArray(value.dimensions)) {
    return value as unknown as ComparisonContext;
  }
  return {
    conversationId,
    projectId: projectId ?? null,
    userGoal,
    confirmedRequirements: [],
    productIds: fallback.products.map((item) => item.id),
    dimensions: fallback.dimensions,
    evidenceRefs: fallback.evidenceRefs,
    thermal: fallback.thermal
  };
}

export type ActiveGeneration = {
  controller: AbortController;
  conversationId: string;
  userId: string;
  stopRequested: boolean;
  stopReason?: "USER" | "CLIENT_DISCONNECTED";
};

/** 进行中的生成任务（按 assistant 消息 ID），供停止端点定位并中止 */
export const activeGenerations = new Map<string, ActiveGeneration & { lockKey: string; lockToken: string; stopKey: string }>();

/** 会话级生成锁释放（校验 token，避免误删他人锁） */
export async function releaseGenerationLock(app: FastifyInstance, lockKey: string, lockToken: string) {
  if (await app.redis.get(lockKey) === lockToken) await app.redis.del(lockKey);
}

/** 停止生成：立刻中止 Abort、取消 Agent Run、释放会话锁，不等待模型流结束。 */
export async function requestStopGeneration(
  app: FastifyInstance,
  messageId: string,
  conversationId: string
) {
  const stopKey = `ai:message:${messageId}:stop`;
  await app.redis.set(stopKey, "USER", "EX", 900);
  const generation = activeGenerations.get(messageId);
  if (generation) {
    generation.stopRequested = true;
    generation.stopReason = "USER";
    generation.controller.abort();
    await releaseGenerationLock(app, generation.lockKey, generation.lockToken);
  } else {
    const [current] = await app.db.select({ status: aiMessages.status })
      .from(aiMessages)
      .where(eq(aiMessages.id, messageId))
      .limit(1);
    if (current && (current.status === "PENDING" || current.status === "STREAMING")) {
      await app.redis.del(`ai:conversation:${conversationId}:generation`);
    }
  }
  await cancelAgentRunsForAssistantMessage(app, messageId, "用户取消");
  await app.db.update(aiMessages).set({
    status: "STOPPED",
    stopReason: "USER",
    finishedAt: new Date()
  }).where(and(
    eq(aiMessages.id, messageId),
    inArray(aiMessages.status, ["PENDING", "STREAMING"])
  ));
}

/** 生成准备失败时把仍停留在 PENDING/STREAMING 的助手消息标失败，避免会话永久占坑。 */
export async function failPendingGenerationMessage(app: FastifyInstance, messageId: string, error: unknown) {
  if (!messageId) return;
  const aiError = error instanceof AiError ? error : toAiError(error);
  await cancelAgentRunsForAssistantMessage(app, messageId, aiError.message);
  await app.db.update(aiMessages).set({
    status: "FAILED",
    errorMessage: aiError.message,
    errorCode: aiError.code,
    finishedAt: new Date()
  }).where(and(
    eq(aiMessages.id, messageId),
    inArray(aiMessages.status, ["PENDING", "STREAMING"])
  ));
}

/** 单用户每分钟生成请求限流 */
export async function enforceAiRateLimit(app: FastifyInstance, userId: string) {
  const minute = Math.floor(Date.now() / 60_000);
  const key = `ai:rate:${userId}:${minute}`;
  const count = await app.redis.incr(key);
  if (count === 1) await app.redis.expire(key, 70);
  if (count > env.AI_RATE_LIMIT_PER_MINUTE) {
    throw new TooManyRequestsError("AI 请求过于频繁，请稍后再试");
  }
}

export async function streamConversationReply(options: {
  app: FastifyInstance;
  request: FastifyRequest;
  reply: FastifyReply;
  user: AuthUser;
  conversation: typeof aiConversations.$inferSelect;
  content: string;
  /** 聊天图片 fileId，不属于项目文件；0 张走原文字流程 */
  attachmentFileIds?: string[];
  /** CHOICE 按钮提交的 optionId，与 content 二选一或同时给出 */
  optionId?: string;
  /** 统一 USER_SELECTION / 兼容旧多选 */
  optionIds?: string[];
  selectedIds?: string[];
  candidateQueryRevision?: number;
  selectedProductIds?: string[];
  action?: ConversationUiAction;
  confirmAction?: "GENERATE_REPORT" | "CONTINUE";
  selectionKind?: "KNOWLEDGE_SOURCE" | "REPORT_TYPE" | "PRODUCT" | "GENERIC";
  /** 传入时跳过场景内自动检索，直接使用该检索结果（知识问答场景；空数组表示无检索结果） */
  knowledgeChunks?: WikiHit[];
  /** B 端版本测试的已确认页面；权限范围由调用方限定，不进入生产检索。 */
  loadPageReferences?: () => Promise<KnowledgeTestReferenceContext>;
  /** 覆盖 done.sources 映射（B 端版本测试可裁剪调试字段） */
  mapSources?: (hits: readonly WikiHit[]) => unknown;
}): Promise<void> {
  const { app, request, reply, user, conversation, content, attachmentFileIds, optionId, optionIds, selectedIds, selectedProductIds, action, confirmAction, selectionKind, knowledgeChunks: providedChunks, mapSources } = options;
  const startedAt = Date.now();
  const requestId = request.id;

  // 敏感词围栏：命中即拦截（不发模型请求），用户消息落库 BLOCKED 并审计
  const blocked = await checkContentFiltered(app.db, conversation.scene, content);
  if (blocked) {
    await app.db.transaction(async (tx) => {
      const [blockedRow] = await tx.insert(aiMessages).values({
        conversationId: conversation.id,
        userId: user.id,
        role: "USER",
        content,
        status: "BLOCKED",
        reasoningMode: conversation.reasoningMode,
        requestId,
        metadata: {
          blockedFilterId: blocked.filterId,
          blockedKeyword: blocked.keyword,
          blockedMatchType: blocked.matchType,
          blockedMatchedText: blocked.matchedText
        }
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_MESSAGE_BLOCKED, targetType: "ai_message", targetId: blockedRow!.id,
        afterJson: {
          filterId: blocked.filterId,
          keyword: blocked.keyword,
          matchType: blocked.matchType,
          matchedText: blocked.matchedText
        }
      });
    });
    throw new AiError("AI_CONTENT_BLOCKED", blocked.hitMessage?.trim() || undefined);
  }

  const chatImages = await validateChatImageAttachments(app, user, attachmentFileIds);

  // 生成请求限流与配额（与历史发送消息端点行为一致）
  await enforceAiRateLimit(app, user.id);
  await enforceAiQuota(app, user);
  const releaseQuota = createConcurrencyRelease(app, user.id);
  let lockKey = "";
  let lockToken = "";
  let createdAssistantMessageId = "";
  let preparationStream: {
    stopKey: string;
    generation: ActiveGeneration;
    progress: ReturnType<typeof createProcessingProgress>;
    cleanup: () => void;
  } | undefined;
  try {

  if (conversation.projectId) {
    const [project] = await app.db.select().from(projects).where(and(
      eq(projects.id, conversation.projectId), isNull(projects.deletedAt)
    )).limit(1);
    if (!project || !canViewProject(user, project)) throw new NotFoundError("关联项目不存在或无权查看");
  }

  const [activeMessage] = await app.db.select({ id: aiMessages.id }).from(aiMessages)
    .where(and(
      eq(aiMessages.conversationId, conversation.id),
      inArray(aiMessages.status, ["PENDING", "STREAMING"])
    )).limit(1);
  if (activeMessage) throw new ConflictError("当前会话已有正在生成的 AI 回答");

  const lockKeyName = `ai:conversation:${conversation.id}:generation`;
  lockKey = lockKeyName;
  lockToken = randomUUID();
  if (await app.redis.set(lockKey, lockToken, "EX", 900, "NX") !== "OK") {
    throw new ConflictError("当前会话已有正在生成的 AI 回答");
  }
  await cancelRunningAgentRuns(app, conversation.id, "被新的生成请求中止");

  let runtime: SceneRuntime;
  try {
    runtime = await resolveSceneRuntime(app.db, conversation.scene, conversation.reasoningMode);
  } catch (error) {
    await releaseGenerationLock(app, lockKey, lockToken);
    throw error;
  }

  const [userMessage, assistantMessage] = await app.db.transaction(async (tx) => {
    const [userRow] = await tx.insert(aiMessages).values({
      conversationId: conversation.id,
      userId: user.id,
      role: "USER",
      content,
      status: "COMPLETED",
      reasoningMode: conversation.reasoningMode,
      requestId
    }).returning();
    const [assistantRow] = await tx.insert(aiMessages).values({
      conversationId: conversation.id,
      role: "ASSISTANT",
      content: "",
      status: "PENDING",
      reasoningMode: conversation.reasoningMode,
      providerId: runtime.primary.providerId,
      provider: runtime.primary.providerName,
      modelId: runtime.primary.modelRef.id,
      model: runtime.primary.modelId,
      promptVersionId: runtime.promptVersionId,
      promptTemplateVersion: runtime.promptVersionNumber,
      requestId,
      metadata: { reasoningMode: conversation.reasoningMode, reasoning: runtime.reasoning }
    }).returning();
    if (chatImages.length > 0) {
      await tx.insert(aiMessageAttachments).values(chatImages.map((image, index) => ({
        messageId: userRow!.id,
        fileId: image.fileId,
        attachmentType: "IMAGE" as const,
        sortOrder: index,
        visionStatus: "PENDING" as const
      })));
    }
    return [userRow!, assistantRow!];
  });
  createdAssistantMessageId = assistantMessage.id;

  // 权限、配额、会话锁及消息身份已核验；从实际准备阶段开始推送，不能等检索结束才显示进度。
  const stopKey = `ai:message:${assistantMessage.id}:stop`;
  const generation = { controller: new AbortController(), conversationId: conversation.id, userId: user.id,
    stopRequested: false, stopReason: undefined as ActiveGeneration["stopReason"], lockKey, lockToken, stopKey };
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
  writeSse(reply, "message", { messageId: assistantMessage.id, userMessageId: userMessage.id, conversationId: conversation.id, requestId });
  const progress = createProcessingProgress(reply);
  preparationStream = { generation, stopKey, progress, cleanup: () => {
    streamFinished = true;
    reply.raw.off?.("close", onClientClose);
    activeGenerations.delete(assistantMessage.id);
  } };
  reply.raw.once?.("close", onClientClose);
  const checkPreparation = () => {
    if (generation.stopRequested || generation.controller.signal.aborted)
      throw Object.assign(new Error("AI 回答已请求停止"), { name: "AbortError" });
  };
  progress.start("understanding");

  let vision: VisionContext | null = null;
  if (chatImages.length > 0) {
    progress.start("images");
    try {
      vision = await describeChatImages(app, chatImages, content);
      checkPreparation();
      progress.complete("images");
      await app.db.update(aiMessageAttachments).set({
        visionStatus: "SUCCEEDED",
        visionResultJson: visionResultPayload(vision, chatImages.map((image) => image.fileId)),
        semanticSummary: vision.semanticSummary,
        extractedText: vision.extractedText,
        detectedObjectsJson: vision.detectedObjects,
        visionModel: vision.modelId
      }).where(eq(aiMessageAttachments.messageId, userMessage.id));
    } catch (error) {
      await app.db.update(aiMessageAttachments).set({
        visionStatus: "FAILED",
        visionResultJson: { error: error instanceof Error ? error.message : "视觉识别失败" }
      }).where(eq(aiMessageAttachments.messageId, userMessage.id));
      throw error;
    }
  }
  const visionContext = vision ? formatVisionContext(vision.text) : null;

  // 会话保温体系上下文（专业场景必选；只注入标识信息，技术规则仍须来自检索/工具）
  const insulationSystem = conversation.insulationSystemId
    ? await getPublishedInsulationSystem(app.db, conversation.insulationSystemId)
    : null;

  const waitingRunPreview = await getActiveAgentRun(app, conversation.id);
  const waitingPreviewState = waitingRunPreview ? parseAgentRunState(waitingRunPreview.stateJson) : null;
  const currentTaskState = await getConversationTaskState(app, conversation.id);
  if (providedChunks === undefined) currentTaskState.adviceBusinessContext = await loadAdviceBusinessContext(app, conversation, currentTaskState, userMessage.id);
  const queryBefore = structuredClone(currentTaskState.lastReferenceLookup?.query ?? {});
  const readOnlyLookupBefore = currentConfirmedPageLookup(currentTaskState.confirmedPageLookup, conversation);
  const readOnlyQueryBefore = structuredClone(readOnlyLookupBefore?.query ?? queryBefore);
  const toolRoutes = new Set<string>();
  const onToolRoute = (name: string) => { toolRoutes.add(name); };
  let agentFactValidationCode: string | undefined;
  let actionAvailability: Awaited<ReturnType<typeof explainCandidateAvailability>>;
  let readOnlyAvailability: Awaited<ReturnType<typeof explainReadOnlyReferenceAvailability>>;
  let referencePlanSourceMessageId: string | undefined;
  let chatReferenceRetention: import("./solution-action-semantic.js").SolutionSelectionIntent["chatReferenceRetention"];
  let reportQueued = false;
  const onReportQueued = () => { reportQueued = true; };
  const onFactValidation = (code: string) => { agentFactValidationCode = code; };
  const parsedDomain = providedChunks === undefined ? await resolveDomainTurn({ app, request, user, conversation, userMessage: content, taskState: currentTaskState, currentUserMessageId: userMessage.id }) : undefined;
  checkPreparation();
  // 思考链：放在条件解析之后写，才能反映本轮刚确认的条件（只影响展示，不改对话流程）
  /**
   * 第一步就把「已知什么、还差什么」说清楚。
   * 原来只写「已梳理问题」，客户看不出系统到底掌握了哪些条件。
   */
  {
    // 条件在 selection_tasks 里，conversationTaskState 只有会话级上下文
    const selectionState = await loadActiveTask(app.db, user.id, conversation.id).catch(() => null);
    const state = (selectionState
      ? { ...(selectionState.task as Record<string, unknown>), parts: selectionState.parts }
      : null) as {
      regionName?: string | null; regionCode?: string | null; buildingType?: string | null
      parts?: Array<{ applicationPart?: string; systemScope?: string[]; systemScopeNames?: string[]; targetK?: number | null; calculationMode?: string | null }>
    } | null;
    const partLabel = (value?: string) => (value === "ROOF" ? "屋面" : value === "EXTERNAL_WALL" ? "外墙" : "");
    const known: string[] = [];
    const missing: string[] = [];
    if (state?.regionName || state?.regionCode) known.push(`所在地区 ${state.regionName ?? state.regionCode}`);
    else missing.push("所在地区");
    if (state?.buildingType === "RESIDENTIAL") known.push("居住建筑");
    else if (state?.buildingType === "PUBLIC") known.push("公共建筑");
    else missing.push("建筑类型");
    const firstPart = state?.parts?.[0];
    const partText = partLabel(firstPart?.applicationPart);
    if (partText) known.push(`部位 ${partText}`);
    else missing.push("保温部位");
    const systemText = firstPart?.systemScopeNames?.length ? firstPart.systemScopeNames.join("、") : "";
    if (systemText) known.push(`系统 ${systemText}`);
    else missing.push("保温系统");
    if (firstPart?.targetK != null) known.push(`目标 K ≤ ${firstPart.targetK}`);
    else missing.push("传热系数要求");
    if (firstPart?.calculationMode) known.push(firstPart.calculationMode === "LAYERED" ? "分层计算" : "当量计算");
    else missing.push("计算口径");
    const text = `${known.length ? `已掌握：${known.join(" · ")}。` : ""}`
      + `${missing.length ? `还差：${missing.join("、")}。` : "条件已齐，可以按这些条件筛选档位。"}`;
    progress.complete("understanding", text);
  }
  let domainDecision = parsedDomain?.intent === "SOLUTION_ADVICE" && options.candidateQueryRevision != null
    && options.candidateQueryRevision !== currentTaskState.lastReferenceLookup?.candidateQueryRevision
    ? { ...targetedDomainFallback(currentTaskState, "LLM", "REVISION_CHANGED"), unresolved: ["候选列表已变化，请基于最近显示的候选继续参考建议。"] } : parsedDomain;
  /**
   * 客户只回一个明确数值（0.15 / 0.4 / 0.3 左右）时，模型常判成「需要澄清」，
   * 于是又反问「是不是传热系数」。规则层已经不管这情形了，模型层也要压住，
   * 否则同一个反问会从另一条路径冒出来。
   */
  if (domainDecision && domainDecision.intent === "CLARIFY"
    && /^\s*[01](?:\.\d{1,3})?\s*(?:左右|上下|以下|以内)?\s*$/.test(content)) {
    domainDecision = { ...domainDecision, intent: "SOLUTION_ADVICE", unresolved: [] };
  }

  /**
   * 客户只回一个明确数值（0.15 / 0.4 / 0.3 左右）时，模型常判成「需要澄清」，
   * 于是又反问「是不是传热系数」。规则层已经不管这情形了，模型层也要压住，
   * 否则同一个反问会从另一条路径冒出来。
   */
  if (domainDecision && domainDecision.intent === "CLARIFY"
    && /^\s*[01](?:\.\d{1,3})?\s*(?:左右|上下|以下|以内)?\s*$/.test(content)) {
    domainDecision = { ...domainDecision, intent: "SOLUTION_ADVICE", unresolved: [] };
  }

  /**
   * 「就这些生成报告」这类说法，模型常判成普通选型，结果又重复一遍推荐语。
   * 报告意图很明确，这里做确定性覆盖，不让它取决于模型发挥。
   */
  if (domainDecision && domainDecision.intent !== "REPORT_REQUEST"
    && /(生成|出|做|整理成|弄)(一?份|个)?(正式|方案)?报告|报告(发给|给我|出|生成)|报告吧/.test(content)) {
    domainDecision = { ...domainDecision, intent: "REPORT_REQUEST", requestedEffect: "REPORT_GENERATION" } as typeof domainDecision;
  }
  const invalidatedAdvice = invalidateAdviceOnTopicChange(currentTaskState, domainDecision?.intent, content, domainDecision);
  if (invalidatedAdvice !== currentTaskState) {
    Object.assign(currentTaskState, invalidatedAdvice);
    await saveConversationTaskState(app, conversation.id, currentTaskState);
  }
  const solutionContext = { app, request, user, conversation, domainDecision };
  if (domainDecision?.mutation === "QUERY" || domainDecision?.semantic?.relation === "SWITCH_TOPIC"
    || domainDecision?.semantic?.relation === "CANCEL") delete currentTaskState.referenceReportReadContext;
  if (domainDecision && !domainDecision.semantic?.pageQuery && (domainDecision.mutation === "SOLUTION" || domainDecision.mutation === "REPORT"
    || domainDecision.mutation === "CALCULATE" || domainDecision.semantic?.relation === "SWITCH_TOPIC")) delete currentTaskState.confirmedPageLookup;
  const solutionEnabled = providedChunks === undefined && (user.clientType === "C_APP" || user.clientType === "PC_AI");
  /**
   * 合规类提问（执行哪个标准、限值多少）不走选型增量：
   * 否则「外墙」一词就会把任务推进到第二步，回复变成"您要做哪套系统"，
   * 把客户问的标准要求完全盖掉。
   */
  const complianceQuestion = isThermalComplianceIntent(content);
  // 选型增量是辅助能力：抽不到、读不到任务都不应打断本轮回答
  const selectionTurn = solutionEnabled && !complianceQuestion
    ? await applySelectionDeltaTurn(solutionContext, content, domainDecision?.semantic?.selectionDelta ?? null)
      .catch((error: unknown) => {
        // 吞掉但必须留痕：选型链路的异常不能静默，否则排查时只剩"没有进入选型"
        solutionContext.app.log?.warn?.({ err: error }, "选型增量处理失败，本轮按普通对话继续");
        return null;
      })
    : null;
  const absorbed: AbsorbSelectionResult | null = solutionEnabled
    ? await absorbCustomerSelection(solutionContext, content).catch((): AbsorbSelectionResult | null => (
      selectionTurn?.blockedFormal
        ? { hold: selectionTurn.followUp || null, recommendNow: false, dto: selectionTurn.dto }
        : null
    ))
    : null;
  /**
   * 推送用最新状态：absorbCustomerSelection 在本轮可能改写了任务（例如改城市），
   * 而 selectionTurn 的 dto 是它之前算的。用旧 dto 会让界面停在旧城市。
   */
  const selectionTaskForSse = absorbed?.dto ?? selectionTurn?.dto ?? null;
  /** 本轮城市被改写时，必须告诉用户「之前的结果已失效」，不能静默换掉条件 */
  const regionChanged = Boolean(selectionTurn && selectionTaskForSse
    && selectionTurn.dto.regionName !== selectionTaskForSse.regionName);
  const withRegionNote = (text: string) => (regionChanged
    // 改城市会让原推荐失效：既要说明已改，也要说明旧结果不能再用
    ? `已按${selectionTaskForSse?.regionName ?? "新城市"}更新项目城市，之前的推荐已作废并重新核对。${text}`
    : text);
  // 先把本轮收到的条件确认一句，再问下一项；否则客户说了 K 却只听到「你要做什么系统」
  const selectionHold = absorbed?.hold
    ? `${absorbed.acknowledged ?? ""}${absorbed.hold}`
    : null;
  const recommendNow = absorbed?.recommendNow === true;
  const directAdvice = domainDecision?.intent === "SOLUTION_ADVICE";
  const adviceQuery = !selectionHold && !recommendNow && directAdvice && Boolean(domainDecision?.requiresCandidateQuery);
  const activeSolution = solutionEnabled && !directAdvice ? await loadActiveSolution(solutionContext) : null;
  const editableSolution = isEditableSolution(activeSolution) && activeSolution.projectId === conversation.projectId ? activeSolution : null;
  const lookupRevision = currentTaskState.lastReferenceLookup?.candidateQueryRevision;
  const solutionIntent = solutionEnabled && domainDecision?.intent === "SOLUTION_ACTION" ? await parseSolutionAction({ ...solutionContext, taskState: currentTaskState }, content,
    solutionPayloadFromLookup(currentTaskState.lastReferenceLookup, editableSolution)) : null;
  if (solutionIntent && options.candidateQueryRevision != null && options.candidateQueryRevision !== lookupRevision)
    solutionIntent.clarification = "候选列表已变化，请重新查询或选择当前候选。";
  const taskDecision = resolveConversationTask({
    uiAction: action,
    currentState: currentTaskState,
    message: content,
    selectedProductIds,
    optionIds: optionIds ?? selectedIds ?? (optionId ? [optionId] : undefined),
    selectedIds,
    confirmAction: confirmAction === "GENERATE_REPORT" ? "GENERATE_REPORT" : confirmAction === "CONTINUE" ? "CONTINUE" : undefined,
    waitingType: waitingPreviewState?.waiting?.type,
    selectionKind: selectionKind ?? waitingPreviewState?.waiting?.selectionKind ?? waitingPreviewState?.waiting?.request?.selectionKind
  });
  const validatedReportResume = taskDecision.generateReportNow && waitingRunPreview?.status === "WAITING_USER_INPUT"
    ? await prepareResumeState(waitingRunPreview, content, optionId, { optionIds: optionIds ?? selectedIds, selectedIds,
      selectionKind: selectionKind ?? waitingPreviewState?.waiting?.selectionKind, confirmAction }) : null;
  const reportAuthorization = isCurrentReportUiAction(action, confirmAction, validatedReportResume)
    ? { userId: user.id, conversationId: conversation.id,
      reportType: validatedReportResume?.selectedUserSelection?.selectionKind === "PRODUCT" ? "material_compare"
        : validatedReportResume?.selectedUserSelection?.selectionKind === "REPORT_TYPE" ? validatedReportResume.selectedUserSelection.selectedIds[0]
        : taskDecision.state.selectedReportType } : undefined;
  const reportContext = { app, request, user, conversation, userMessage: content, taskState: taskDecision.state, domainDecision, reportAuthorization };
  const reportAuthorized = hasReportAuthorization(reportContext);
  const directReferenceReport = !reportAuthorized && hasReferenceReportAuthorization(reportContext);
  const directSolutionReport = reportAuthorized && isSolutionReportRequest(reportContext,
    validatedReportResume?.selectedUserSelection?.selectionKind === "PRODUCT" ? "material_compare" : taskDecision.state.selectedReportType);
  if (domainDecision?.mutation === "NONE" && !action && !selectedIds?.length && !optionIds?.length && !optionId && !reportAuthorization) taskDecision.state = currentTaskState;
  else await saveConversationTaskState(app, conversation.id, taskDecision.state);
  const taskContext = formatConversationTaskContext(domainDecision?.intent === "KNOWLEDGE_EXPLAIN" || domainDecision?.intent === "GENERAL"
    ? { taskType: "GENERAL", userGoal: content } : taskDecision.state);
  const productEvents: Array<{event:string;data:unknown}> = [];
  const priceAsk = /多少钱|什么价|价格|报价|贵不贵/.test(content) && !selectionHold && !recommendNow;
  const selectionCollecting = Boolean(selectionHold || recommendNow || priceAsk);
  if (!selectionCollecting && providedChunks === undefined && domainDecision && ["PRODUCT_DISCOVERY", "PRODUCT_DETAIL", "MATERIAL_COMPARE"].includes(domainDecision.intent)) progress.start("products");
  const productRead = !selectionCollecting && providedChunks === undefined && domainDecision && ["PRODUCT_DISCOVERY","PRODUCT_DETAIL","MATERIAL_COMPARE"].includes(domainDecision.intent)
    ? await resolveProductConsultation({app,request,user,conversation,domainDecision,userMessage:content,taskState:currentTaskState,
      onEvent:(event,data)=>productEvents.push({event,data})}) : undefined;
  checkPreparation();
  progress.complete("products");
  if (productRead) progress.sources(productRead.sources);
  const productReadIds = productRead?.products.map(item=>item.id);
  if (domainDecision?.semantic?.parameterExplanation || domainDecision?.semantic?.complianceExplanation || domainDecision?.intent === "PRODUCT_PARAMETER_QUERY") progress.start("parameters");
  const parameterExplanation = providedChunks === undefined && domainDecision?.semantic?.parameterExplanation
    ? await readProductParameterExplanation({ app, request, user, conversation, domainDecision, userMessage: content, taskState: currentTaskState }) : undefined;
  const complianceExplanation = providedChunks === undefined && domainDecision?.semantic?.complianceExplanation
    ? await readComplianceExplanation({ ...solutionContext, userMessage: content, taskState: currentTaskState }) : undefined;
  if (complianceExplanation) onToolRoute("backend:compliance_explanation");
  const parameterRead = providedChunks === undefined && domainDecision?.intent === "PRODUCT_PARAMETER_QUERY"
    ? await readProductParameters({ app, request, user, conversation, domainDecision, userMessage: content, taskState: currentTaskState })
    : parameterExplanation ? { ...parameterExplanation, sources: [], facts: [], query: undefined, diagnostics: undefined } : undefined;
  checkPreparation();
  progress.complete("parameters");
  if (parameterRead) progress.sources(parameterRead.sources);
  if (parameterExplanation) onToolRoute("backend:product_parameter_explanation");
  if (parameterRead && !parameterExplanation) onToolRoute("backend:product_parameter_query");
  if(productRead) onToolRoute("backend:product_search");
  const directProductRead = Boolean(productRead && domainDecision?.intent !== "MATERIAL_COMPARE");

  const capabilities = providedChunks !== undefined
    ? {
      idle: false,
      needKnowledgeSearch: true,
      explicitKnowledgeRequest: true,
      needProjectContext: Boolean(conversation.projectId),
      needReferenceLookup: false,
      needThermalTool: false,
      needComparisonTool: conversation.scene === AI_SCENES.MATERIAL_COMPARE,
      needProductData: false,
      needReportContext: false
    }
    : resolveAiCapabilities({
      domainDecision,
      message: content,
      projectId: conversation.projectId,
      conversationId: conversation.id,
      scene: conversation.scene
    });

  if (providedChunks === undefined && domainDecision && ["REFERENCE_QUERY", "REFERENCE_REFINE", "REFERENCE_VIEW", "REFERENCE_DETAIL", "COMPARE_CANDIDATES"].includes(domainDecision.intent)) {
    capabilities.needReferenceLookup = true;
    capabilities.needKnowledgeSearch = true;
  }
  if (domainDecision) {
    capabilities.needThermalTool = domainDecision.intent === "THERMAL_CALCULATE";
    capabilities.needReferenceLookup = ["REFERENCE_QUERY", "REFERENCE_REFINE", "REFERENCE_VIEW", "REFERENCE_DETAIL", "COMPARE_CANDIDATES"].includes(domainDecision.intent);
  }
  const directDomainRead = Boolean(domainDecision && (isReferenceRead(domainDecision) || domainDecision.intent === "COMPARE_CANDIDATES" || domainDecision.intent === "CLARIFY" || domainDecision.intent === "COMPLIANCE_CHECK" || directAdvice));
  const pureExplanation = domainDecision?.intent === "KNOWLEDGE_EXPLAIN" && !reportAuthorization && !optionId && !selectedIds?.length && !optionIds?.length;
  const structuredRequest = !selectionHold && !recommendNow && domainDecision && !domainDecision.semantic?.pageQuery && (domainDecision.mutation === "QUERY" || domainDecision.requiresCandidateQuery)
    ? resolveStructuredReferenceQuery(content, currentTaskState.lastReferenceLookup, { intent: "REFERENCE_LOOKUP" }) : null;
  const structuredReference = structuredRequest?.needsClarification ? null : structuredRequest;
  const allowedTools = selectAllowedToolNames({
    capabilities,
    hasProject: Boolean(conversation.projectId),
    allowKnowledgeSearch: runtime.allowKnowledgeSearch
  }).filter(name => !directAdvice && (!structuredReference || name === "search_knowledge"));
  const agentModel = providedChunks !== undefined ? null : await resolveAgentModel(runtime, app.db);
  // 查表由共享查询服务执行一次，不能由Tool Loop决定是否补查已发布图集或重复刷新候选。
  const directCalculation = domainDecision?.intent === "THERMAL_CALCULATE" && Boolean(domainDecision.semantic?.calculationRequest);
  const agentEnabled = Boolean(!selectionCollecting && agentModel && allowedTools.length > 0 && !directCalculation && !domainDecision?.semantic?.calculationRead && !parameterRead && !domainDecision?.semantic?.factRead && domainDecision?.mutation !== "QUERY" && !directDomainRead && !directSolutionReport && !directReferenceReport && !directProductRead && !pureExplanation);

  // Agent 路径由工具按需检索；无工具模型或知识问答注入仍走预检索，避免假装已有 Agent 能力。
  const needKnowledgeLookup = !selectionCollecting && (adviceQuery || !complianceExplanation && !parameterRead && !domainDecision?.semantic?.calculationRead
    && !agentEnabled && !directDomainRead && !directProductRead && capabilities.needKnowledgeSearch);
  if (needKnowledgeLookup && providedChunks === undefined) progress.start("knowledge");
  const { chunks, retrievalFailed } = await loadKnowledgeForGeneration({
    app,
    log: request.log,
    conversationId: conversation.id,
    messageId: assistantMessage.id,
    content,
    projectId: conversation.projectId,
    insulationSystemId: conversation.insulationSystemId ?? null,
    needSearch: needKnowledgeLookup,
    providedChunks
  });
  checkPreparation();
  if (retrievalFailed) progress.interrupt("error");
  else {
    // 说清楚检索到底命中了什么，而不是只写「已完成知识库查询」
    const chunkCount = Array.isArray(chunks) ? chunks.length : 0;
    progress.complete("knowledge", needKnowledgeLookup
      ? (chunkCount > 0
        ? `在知识库里检索到 ${chunkCount} 条相关内容，正在核对是否适用。`
        : "这次在知识库里没有检索到直接相关的内容。")
      : "");
  }
  progress.sources(toAiSources(chunks));
  if(needKnowledgeLookup && providedChunks===undefined) onToolRoute("backend:knowledge");

  const projectContext = conversation.projectId
    ? await resolveProjectContext(app, conversation.projectId)
    : null;
  const comparisonRules = !directAdvice && (domainDecision?.intent === "MATERIAL_COMPARE" || !agentEnabled && (conversation.scene === AI_SCENES.MATERIAL_COMPARE || capabilities.needComparisonTool))
    ? await loadApprovedComparisonRules(app, {})
    : [];
  const shouldInjectKnowledge = !agentEnabled && (providedChunks !== undefined
    || chunks.length > 0
    || retrievalFailed
    || (capabilities.needKnowledgeSearch && capabilities.explicitKnowledgeRequest));
  const candidateEvents: Array<{ event: string; data: unknown }> = [];
  const onCandidateEvent = (event: string, data: unknown) => { if (event === "report_queued") onReportQueued(); candidateEvents.push({ event, data }); };
  /** 对比结论：客户要对比时用它替换推荐语（与推荐同层，便于后续覆盖） */
  let compareNarrative = "";
  /** 对比表数据：落库用，历史回看时能重新渲染 */
  let storedComparison: unknown = null;
  let selectionRecommend: Awaited<ReturnType<typeof querySolutionCandidates>> | null = null;
  if (recommendNow) {
    const active = await loadActiveTask(app.db, user.id, conversation.id).catch(() => null);
    const part = active?.parts.find(item => item.targetK != null) ?? active?.parts[0];
    selectionRecommend = part?.targetK != null ? await querySolutionCandidates({ ...solutionContext, onEvent: onCandidateEvent }, {
      intent: "REFERENCE_LOOKUP",
      metric: "K",
      targetK: Number(part.targetK),
      targetValue: Number(part.targetK),
      mode: "MAX_LIMIT",
      systemIds: part.systemScope?.length ? part.systemScope : undefined,
    }) : null;
    if (selectionRecommend) {
      await publishCandidateResult({ ...solutionContext, taskState: taskDecision.state, onEvent: onCandidateEvent }, {
        query: selectionRecommend.queryState,
        candidates: selectionRecommend.candidates,
        createdAt: new Date().toISOString()
      });
      /**
       * 推荐之后补一张「同样做到这个 K，传统材料要厚多少」的对比。
       * 固定热阻取自真实推荐档位（总热阻 − 保温层热阻），不假设墙体；
       * 对照材料只取产品管理里标记为「传统」的已发布产品，没有就整张表不出。
       */
      /**
       * 对比基准要跟着客户选的档位走：客户定了 45mm，就拿 45mm 去比，
       * 而不是固定用最薄档。前面已经加载过 activeSolution，这里直接复用。
       */
      const selectedCandidateId = (activeSolution as { selectedCandidateIds?: string[] } | null)?.selectedCandidateIds?.[0];
      const candidateList = selectionRecommend.candidates;
      const selectedIndex = selectedCandidateId
        ? candidateList.findIndex(item => (item as { candidateId?: string }).candidateId === selectedCandidateId)
        : -1;
      const top = selectedIndex >= 0 ? candidateList[selectedIndex] : candidateList[0];
      // 线上存在「产品层热阻 = 总热阻」的档位，相减为 0，此时回落到表面换热阻 + 基层墙体
      const fixedResistance = top ? await resolveFixedResistance(app.db, {
        totalResistance: top.totalThermalResistance ?? null,
        productResistance: top.productThermalResistance ?? null,
        substrateMaterial: top.substrateMaterial ?? null,
        substrateThicknessMm: top.substrateThickness ?? null
      }).catch(() => null) : null;
      // 客户开口要对比才出表；推荐那一轮只做邀请，不硬塞对比结果
      const wantsCompare = /对比|比较|比一比|比一下|比比|哪个好|优势|差别|区别|差在哪|和.{1,8}比|跟.{1,8}比|比.{1,4}怎么样/.test(content);
      if (top && fixedResistance != null && part?.targetK != null && wantsCompare) {
        const materials = await loadTraditionalMaterials(app.db).catch(() => []);
        const comparison = buildMaterialComparisonPayload({
          materials,
          targetK: Number(part.targetK),
          fixedResistance: fixedResistance.value,
          fixedResistanceBasis: fixedResistance.basis,
          vicp: {
            name: top.systemName ?? "VICP",
            thicknessMm: top.thicknessMm ?? 0,
            kValue: top.kValue ?? 0,
            // 对比表口径：VICP 导热系数 ≤0.005、A2 级不燃。
            // 之前都传 null，导致表里这两行永远是「—」，客户看不出对比基础。
            lambda: VICP_BASELINE.thermalConductivity,
            correctionFactor: 1,
            combustionGrade: VICP_BASELINE.combustionGrade
          }
        });
        if (comparison) {
          storedComparison = comparison;
          writeSse(reply, "material_comparison", comparison);
          // 用真实算出的厚度说话：客户最关心「同样达标，我要多厚、防火够不够」
          const atTarget = (keyword: string) => comparison.materials
            .find(item => item.name.includes(keyword))?.thicknessAtTargets
            .find(item => Math.abs(item.targetK - Number(part.targetK)) < 1e-9)?.thicknessMm ?? null;
          const pairs = [
            ["岩棉板", atTarget("岩棉")],
            ["热固复合聚苯板", atTarget("热固")],
            ["石墨板 GEPS", atTarget("石墨")],
            ["XPS", atTarget("挤塑")],
            ["聚氨酯", atTarget("聚氨酯")]
          ].filter(([, mm]) => typeof mm === "number" && mm! > 0) as Array<[string, number]>;
          const vicpMm = Number(top.thicknessMm ?? 0);
          const thinnestOther = pairs.length ? Math.min(...pairs.map(([, mm]) => mm)) : null;
          const ratio = thinnestOther && vicpMm > 0 ? (thinnestOther / vicpMm).toFixed(1) : "";
          // 取对比表里倍数最小的那种（聚氨酯 4~3 倍），说法统一到客户手里的表
          const thinnestRatioMaterial = (comparison.materials ?? [])
            .filter(item => item.thicknessRatioVsVicp)
            .sort((left, right) => Number.parseInt(left.thicknessRatioVsVicp!.split("~").pop()!, 10) - Number.parseInt(right.thicknessRatioVsVicp!.split("~").pop()!, 10))[0];
          const ratioText = thinnestRatioMaterial?.thicknessRatioVsVicp ?? "";
          const thinnestName = thinnestRatioMaterial?.name ?? "传统材料";
          const fireLine = "防火等级上，VICP 是 A2 级不燃，GEPS、XPS、聚氨酯都是 B1 级；岩棉和 G 型同样是 A2，但厚度要大得多。";
          // 四项口径齐备：导热系数、多档厚度、级别、防火等级
          const lambdaLine = `VICP 导热系数按 ≤0.005 算，传统材料从 0.024 到 0.055 不等，导热系数差一倍，厚度就差一倍。`;
          compareNarrative = `按你要的 K≤${Number(part.targetK).toFixed(2)} 算，VICP 用 ${vicpMm}mm 就够；`
            + (pairs.length ? `换成${pairs.map(([name, mm]) => `${name}要 ${mm}mm`).join("、")}。` : "")
            // 倍数用对比表口径（同标准下材料厚度比），不用精算值——
            // 精算含基层墙体热阻，会把倍数压到 2 倍左右，和表里的 4~3 倍自相矛盾
            + (ratioText ? `就算最薄的${thinnestName}，同标准下也要做到 VICP 的 ${ratioText} 厚度。` : "")
            + `${lambdaLine}${fireLine}`
            + `对${selectionTaskForSse?.regionName ?? "你这边"}的${selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "住宅" : "公建"}外墙来说，直接用 VICP 能省下外墙厚度和锚固、找平这些配套工序。`
            + `要现在出方案报告吗？说一声我就按这套条件生成。`;
        }
      }
    }
  }
  if (domainDecision?.semantic?.factRead || capabilities.needReferenceLookup || adviceQuery) progress.start("references");
  const factReadResult = providedChunks === undefined && domainDecision?.semantic?.factRead
    && (domainDecision.intent === "KNOWLEDGE_EXPLAIN" || domainDecision.intent === "REFERENCE_DETAIL") ? await resolveReferenceFactRead({
    ...solutionContext, userMessage: content, taskState: taskDecision.state, candidateQueryRevision: options.candidateQueryRevision }, chunks) : undefined;
  const referenceQuery = selectionHold || recommendNow ? undefined : factReadResult ?? (adviceQuery && !structuredReference
    ? await resolveReferenceQueryWithoutAgent({ ...solutionContext, userMessage: content, taskState: taskDecision.state, onEvent: onCandidateEvent,
      domainDecision: { ...domainDecision!, intent: "REFERENCE_REFINE", mutation: "QUERY" }, candidatePublication: "READ_ONLY_ADVICE" })
    : !directAdvice && !structuredReference && !solutionIntent && providedChunks === undefined && !agentEnabled && (capabilities.needReferenceLookup || directDomainRead) && (!waitingRunPreview || directDomainRead)
    ? await resolveReferenceQueryWithoutAgent({ app, request, user, conversation, userMessage: content, taskState: taskDecision.state, onEvent: onCandidateEvent, domainDecision, candidateQueryRevision: options.candidateQueryRevision }) : undefined);
  if (referenceQuery) onToolRoute("compliance" in referenceQuery ? "backend:compliance_read" : "readOnly" in referenceQuery ? "backend:reference_read" : directDomainRead ? "backend:clarify" : "backend:reference_query");
  checkPreparation();
  if (referenceQuery) progress.sources(referenceQuery.sources);
  const complianceResult = referenceQuery && "compliance" in referenceQuery && referenceQuery.compliance && typeof referenceQuery.compliance === "object"
    ? referenceQuery.compliance as {status:string;candidateId?:string} : undefined;
  const referenceFacts = referenceQuery && (referenceQuery.needsClarification || referenceQuery.facts.queryDiagnostics || referenceQuery.facts.candidates.length || referenceQuery.facts.nearbyCandidates?.length || referenceQuery.facts.identityMatchedButMetricFailed?.length)
    ? referenceQuery.facts : undefined;
  const referencePageQuery = structuredReference?.query ?? referenceQuery?.facts.query;
  const scopedReferencePageQuery = taskDecision.state.confirmedKnowledgeSourceIds?.length && !referencePageQuery?.documentIds
    ? { ...referencePageQuery, documentIds: taskDecision.state.confirmedKnowledgeSourceIds } : referencePageQuery;
  const pageReferences = selectionCollecting || solutionIntent ? undefined : providedChunks !== undefined && options.loadPageReferences ? await options.loadPageReferences()
    : (!directDomainRead || adviceQuery) && !agentEnabled && (capabilities.needReferenceLookup || adviceQuery)
      ? referenceFacts ? undefined : await loadUnifiedReferencePages(solutionContext,
        taskDecision.state.confirmedKnowledgeSourceIds?.length ? chunks.filter(hit => taskDecision.state.confirmedKnowledgeSourceIds!.includes(hit.documentId)) : chunks,
        content, scopedReferencePageQuery) : undefined;
  const knowledgeContext = shouldInjectKnowledge
    ? (pageReferences?.authoritative ? null : formatKnowledgeContext(chunks, { retrievalFailed })) : null;
  checkPreparation();
  progress.complete("references");
  if (pageReferences) progress.sources(pageReferences.pages.map(item => ({ title: item.page.documentTitle, pageLabel: item.page.pageLabel })));
  const knowledgeSolutionCandidates = pageReferences && "solutionCandidates" in pageReferences && Array.isArray(pageReferences.solutionCandidates)
    ? pageReferences.solutionCandidates as import("./solution-workflow.js").SolutionCandidateSnapshot[] : [];
  const adjustmentAnswer = domainDecision?.adjustmentBaseline && domainDecision.mutation === "QUERY"
    ? describeReferenceAdjustment(domainDecision.adjustmentBaseline, (referenceQuery && "candidates" in referenceQuery ? referenceQuery.candidates : undefined) ?? knowledgeSolutionCandidates,
      pageReferences?.requestQuery?.thicknessMm ?? referenceQuery?.facts.query.thicknessMm) : undefined;
  if (adjustmentAnswer && pageReferences?.authoritative) pageReferences.answer = `${adjustmentAnswer}\n\n${pageReferences.answer}`;
  if (domainDecision?.queryResultMode === "FACTS_ONLY" && pageReferences) {
    pageReferences.readOnlyPageFacts = true;
    pageReferences.pages.forEach(page => { page.answerStyle = undefined; });
  }
  if (pageReferences?.authoritative && (pageReferences.readOnlyPageFacts || domainDecision?.mutation === "QUERY")
    && pageReferences.query && !pageReferences.query.unresolved?.length)
    taskDecision.state.confirmedPageLookup = { query: pageReferences.query, requestQuery: pageReferences.requestQuery ?? referencePageQuery, createdAt: new Date().toISOString(), conversationId: conversation.id,
      userId: user.id, projectId: conversation.projectId, clientApp: conversation.clientApp,
      matchedCount: pageReferences.queryDiagnostics?.matchedCount ?? pageReferences.totalMatched, sourceMessageId: assistantMessage.id };
  if (solutionEnabled && !selectionHold && !recommendNow && !pageReferences?.readOnlyPageFacts && (knowledgeSolutionCandidates.length || pageReferences?.authoritative && pageReferences.query?.documentIds?.length))
    await publishCandidateResult({ ...solutionContext, taskState: taskDecision.state, onEvent: onCandidateEvent, candidatePublication: "READ_ONLY_ADVICE" }, {
      query: pageReferences?.query ?? referenceQuery?.facts.query ?? taskDecision.state.lastReferenceLookup?.query ?? {}, candidates: knowledgeSolutionCandidates, createdAt: new Date().toISOString() });
  if (adviceQuery && !referenceQuery?.needsClarification && taskDecision.state.lastReferenceLookup?.candidateQueryRevision === lookupRevision)
    await publishCandidateResult({ ...solutionContext, taskState: taskDecision.state, onEvent: onCandidateEvent, candidatePublication: "READ_ONLY_ADVICE" }, {
      query: structuredReference?.query ?? referenceQuery?.facts.query ?? {}, candidates: [], createdAt: new Date().toISOString() });
  if (adviceQuery && !referenceQuery?.needsClarification) taskDecision.state = advanceAdviceBusinessContext(taskDecision.state, conversation, "REFERENCE_QUERY", content, "本轮条件对应的候选", Date.now());
  // 建议中的查询也必须使用实际查询结论；不能用通用建议遮住未决条件或真实零命中。
  const adviceQueryNeedsAnswer = adviceQuery && referenceQuery && (referenceQuery.needsClarification || referenceQuery.facts.queryDiagnostics?.matchedCount === 0);
  const adviceResult = directAdvice && !adviceQueryNeedsAnswer ? await resolveSolutionAdvice({ ...solutionContext, userMessage: content, taskState: taskDecision.state,
    candidateQueryRevision: adviceQuery ? taskDecision.state.lastReferenceLookup?.candidateQueryRevision : options.candidateQueryRevision,
    domainDecision: adviceQuery ? { ...domainDecision!, semantic: domainDecision?.semantic ? { ...domainDecision.semantic,
      // SET/CLEAR已由查询服务核验并落实到SSOT；建议视图不再重放原始语义提案。
      constraintPatch: referenceQuery?.facts.queryDiagnostics && !referenceQuery.needsClarification
        ? domainDecision.semantic.constraintPatch.filter(patch => patch.op === "EXCLUDE_FROM_THIS_ADVICE") : domainDecision.semantic.constraintPatch,
      reference: { ...domainDecision.semantic.reference, scope: "LAST_VISIBLE_CANDIDATES", revision: taskDecision.state.lastReferenceLookup?.candidateQueryRevision ?? null } } : undefined,
      referenceScope: "LATEST_VISIBLE" } : domainDecision }) : undefined;
  if (adviceResult) onToolRoute("backend:solution_advice");
  const answerContract = resolveAnswerContract({
    domainDecision,
    taskType: taskDecision.state.taskType,
    capabilities,
    skipToolLoop: taskDecision.skipToolLoop,
    message: content,
    lastReferenceLookup: taskDecision.state.lastReferenceLookup
  });
  const built = await buildAiContext({
    app,
    conversation,
    user,
    currentMessage: content,
    runtime,
    projectContext,
    insulationSystemContext: insulationSystem
      ? formatInsulationSystemContext({ name: insulationSystem.name, code: insulationSystem.code, systemType: insulationSystem.systemType })
      : null,
    knowledgeContext,
    knowledgeReferenceContext: pageReferences?.context,
    ruleContext: comparisonRules.length > 0 ? formatComparisonRuleContext(comparisonRules) : null,
    thermalContext: referenceFacts ? renderAllowedFactsForModel(referenceFacts) : !agentEnabled && capabilities.needThermalTool ? formatThermalCapabilityContext() : null,
    visionContext,
    taskContext,
    answerContract,
    excludeMessageIds: [userMessage.id, assistantMessage.id]
  });
  const system = (pageReferences?.context ? `${built.system}\n\n${KNOWLEDGE_PAGE_REFERENCE_INSTRUCTIONS}` : built.system)
    + (productRead ? `\n\n${formatProductAnswerInstructions(productRead.facts)}` : "");
  const messages: ModelMessage[] = built.messages;

  checkPreparation();
  let selectionAttached = false;
  for (const { event, data } of candidateEvents) {
    if (event === "solution_state" && selectionTurn && data && typeof data === "object") {
      writeSse(reply, event, { ...data, selectionTask: selectionTaskForSse ?? selectionTurn.dto, selectionFollowUp: selectionTurn.followUp });
      selectionAttached = true;
    } else writeSse(reply, event, data);
  }
  if (selectionTurn && !selectionAttached) writeSse(reply, "solution_state", { selectionTask: selectionTaskForSse ?? selectionTurn.dto, selectionFollowUp: selectionTurn.followUp });
  await app.db.update(aiMessages).set({ status: "STREAMING", startedAt: new Date() }).where(eq(aiMessages.id, assistantMessage.id));
  progress.start("composing");

  let fullText = "";
  let streamUsage: LanguageModelUsage | undefined;
  let usedFallback = false;
  let originalFailedModel: string | null = null;
  /** 产品咨询的事实校验结果：模型组织通过为 CATALOG_VERIFIED，回落时如实记录原因。 */
  let productFactCode: string | null = null;
  let productAnswerAudit: unknown;
  let referenceFactCode: string | null = null;
  let referenceAnswerAudit: unknown;
  let agentSources: unknown[] | null = null;
  let referencePages: unknown[] = [];
  let finishReason: "COMPLETED" | "WAITING_USER_INPUT" = "COMPLETED";
  let customerHelpComposed = false;

  const streamBody = async (modelConfig: typeof runtime.primary) => {
    const earlier = messages.flatMap(item => {
      if (typeof item.content === "string") return [item.content];
      if (!Array.isArray(item.content)) return [];
      return item.content.flatMap(part => typeof part === "object" && part && "text" in part && part.text ? [String(part.text)] : []);
    });
    // earlier 里最后一条就是当前这句用户消息，直接传给澄清器会导致「永远看不到上一句助手话术」，
    // 于是系统刚问完传热系数、客户答 0.45，又被反问一遍。这里取最后一条助手侧的话。
    const dialogueHistory = [...(earlier ?? [])].filter(item => item.trim() !== content.trim());
    const lastAssistantTurn = [...dialogueHistory].reverse().find(item => /传热系数|当量|分层|体系|系统|城市|建筑/.test(item)) ?? "";
    const scripted = resistanceDialogueTurn(content, lastAssistantTurn ? [lastAssistantTurn] : []);
    if (process.env.SEL_DEBUG) console.warn("SCRIPTED", JSON.stringify({ ok: Boolean(scripted), last: String(lastAssistantTurn).slice(0, 50) }));
    if (scripted) {
      fullText = scripted;
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    if (selectionHold) {
      fullText = withRegionNote(selectionHold);
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    /**
     * 「出报告」这类要求不交给模型判断要不要调工具：
     * 客户已经选定系统、K 和口径，条件就是确认过的，这里直接生成正式方案报告。
     */
    /**
     * 报告要求有显式和承接两种：
     * 显式——「出报告」「生成一份报告」；承接——上一轮我问过「要现在出方案报告吗」，客户回「可以/好/继续」。
     * 后者不做的话，客户顺着话头说「可以」就落到普通选型里，体验断掉。
     */
    const explicitReport = isExplicitReportRequest(content);
    const confirmOnly = /^\s*(可以|好|好的|行|嗯|好呀|继续|继续吧|那就出吧|出吧|要|需要)[\s。！!]*$/.test(content.trim());
    let askedReportLastTurn = false;
    if (confirmOnly) {
      try {
        const recentAssistant = await app.db.select({ content: aiMessages.content }).from(aiMessages)
          .where(and(eq(aiMessages.conversationId, conversation.id), eq(aiMessages.role, "ASSISTANT")))
          .orderBy(desc(aiMessages.createdAt)).limit(3);
        askedReportLastTurn = recentAssistant.some(item => /要现在出方案报告吗|要不要.*报告|出.*报告吗/.test(item.content ?? ""));
      }
      catch { askedReportLastTurn = false; }
    }
    if (explicitReport || (confirmOnly && askedReportLastTurn)) {
      try {
        const generated = await generateSolutionSchemeReport({
          app,
          conversationId: conversation.id,
          projectId: conversation.projectId ?? null,
          userId: user.id,
          userName: ""
        });
        if (generated) {
          // 报告轮不再挂推荐参数表，后续所有「是否带表格」的判断都靠这个标记
          reportQueued = true;
          writeSse(reply, "report_queued", { reportId: generated.reportId, taskId: generated.taskId, status: "QUEUED", reportType: "solution_scheme" });
          fullText = "已按你确认的条件生成方案报告，正在出 PDF。报告里有逐层传热系数推导、产品参数表，做过对比的话也会带上对比结论。";
          writeSse(reply, "delta", { text: fullText });
          return;
        }
        fullText = "出报告还需要先把条件定齐：保温系统、目标传热系数、按当量还是分层算。补齐后我马上生成。";
        writeSse(reply, "delta", { text: fullText });
        return;
      }
      catch (error) {
        /**
         * 报告没生成就直说。以前这里只记一条日志，然后继续往下走，
         * 客户点「出报告」会原封不动再收到一遍推荐话术，看起来像系统没听懂。
         */
        request.log?.warn?.({ err: error, code: (error as { code?: string })?.code }, "方案报告生成失败");
        fullText = "这份报告这次没生成成功，你的条件我没动。可以直接点下方「生成报告」再来一次；如果还不行，告诉我你想用哪套构造编号，我按编号出。";
        writeSse(reply, "delta", { text: fullText });
        return;
      }
    }
    if (selectionRecommend) {
      // 用本次真实条件说话，别再念同一句模板：客户刚说「换成分层」「换成三型的」都要有回应
      const recPart = selectionTaskForSse?.parts?.[0];
      const recCandidates = (selectionRecommend as { candidates?: Array<{ systemName?: string, thicknessMm?: number, kValue?: number, constructionCode?: string }> }).candidates ?? [];
      // 候选为空时（零命中）系统名就没了，改从任务条件里取——客户刚选的系统必须出现在回话里
      const sysName = recCandidates[0]?.systemName
        ?? (recPart as { systemScopeNames?: string[] } | undefined)?.systemScopeNames?.join("、")
        ?? "";
      const recK = recPart?.targetK == null ? "" : `K≤${Number(recPart.targetK).toFixed(2)}`;
      const recMode = recPart?.calculationMode === "LAYERED" ? "分层计算" : recPart?.calculationMode === "EQUIVALENT" ? "当量计算" : "";
      const thinnest = [...recCandidates].sort((left, right) => Number(left.thicknessMm) - Number(right.thicknessMm))[0];
      const asked = String(userMessage?.content ?? "");
      const changedNow = /改成|改为|换成|换成分层|换成当量|调整成|重新算/.test(asked);
      /**
       * 多体系时不能只报第一套的名字：客户明明选了 7 套，回话却说「I型VICP薄抹灰」，
       * 会以为只算了这一套。这里按体系数量改说法，并注明最薄那档属于哪一套。
       */
      const scopeCount = (recPart as { systemScope?: string[] } | undefined)?.systemScope?.length ?? 0;
      const systemLabel = scopeCount > 1 ? `${scopeCount} 套体系` : sysName;
      const conditions = [selectionTaskForSse?.regionName, selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "居住建筑" : "公共建筑", systemLabel, recK, recMode]
        .filter(Boolean).join(" · ");
      fullText = selectionRecommend.matchedCount
        ? withRegionNote(`${changedNow ? "好的，已按你刚改的条件重新核对：" : "已按这些条件核对："}${conditions}。`
          + `合格的档位有 ${selectionRecommend.matchedCount} 个`
          + `${thinnest?.thicknessMm != null ? `，其中最薄的是 ${thinnest.thicknessMm}mm（K=${Number(thinnest.kValue).toFixed(3)}${scopeCount > 1 && thinnest.systemName ? `，属于${thinnest.systemName}` : ""}）` : ""}。`
          + `具体数值见下方表格；想用哪套直接说${recCandidates[0]?.constructionCode ? `「${recCandidates[0].constructionCode}」` : "构造编号"}或「全都」。`
          + `要现在出方案报告吗？想先看和岩棉板、XPS 这些传统材料的对比，也可以说一声。`)
        : withRegionNote(await (async () => {
          /**
           * 部位与系统不匹配是最常见的「查不到」原因：
           * 客户要做屋面，选的却是「预制混凝土夹心外墙板」，这时候让人去放宽 K 值是误导。
           */
          const partIsRoof = (recPart as { applicationPart?: string } | undefined)?.applicationPart === "ROOF";
          const names = String(systemLabel ?? "") + sysName;
          const mentionsWall = /外墙/.test(names);
          const mentionsRoof = /屋面|屋顶/.test(names);
          if ((partIsRoof && mentionsWall) || (!partIsRoof && mentionsRoof)) {
            return `按 ${conditions} 查过了，没有可用档位——您要做的是${partIsRoof ? "屋面" : "外墙"}，但选中的系统是${mentionsWall ? "外墙" : "屋面"}系统，部位对不上。`
              + `${partIsRoof ? "如果实际要做外墙，我按外墙重查；如果要屋面，建议换一套屋面用的系统。" : "如果实际要做屋面，我按屋面重查；如果要外墙，建议换一套外墙用的系统。"}`;
          }
          /**
           * 零命中时先查另一口径有没有数据，再给建议：
           * 「换一种算法」太笼统，客户不知道换什么，也不知道换了有没有。
           */
          const systemIds = ((recPart as { systemScope?: string[] } | undefined)?.systemScope ?? []).filter(Boolean);
          const currentMode = (recPart as { calculationMode?: "EQUIVALENT" | "LAYERED" | null } | undefined)?.calculationMode ?? null;
          const otherMode: "EQUIVALENT" | "LAYERED" = currentMode === "LAYERED" ? "EQUIVALENT" : "LAYERED";
          const countInMode = async (mode: "EQUIVALENT" | "LAYERED") => {
            if (!systemIds.length) return 0;
            try {
              const [row] = await app.db.select({ total: count() }).from(thermalReferenceRows)
                .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
                .where(and(inArray(constructionSchemes.systemId, systemIds), eq(thermalReferenceRows.calculationMode, mode)));
              return Number(row?.total ?? 0);
            } catch { return 0; }
          };
          const currentCount = currentMode ? await countInMode(currentMode) : 0;
          const otherCount = await countInMode(otherMode);
          const modeName = recMode ? recMode.replace("计算", "") : "";
          const otherName = otherMode === "LAYERED" ? "分层" : "当量";
          /**
           * 「查不到」有两种完全不同的原因，提示必须分开：
           * 一种是这一口径压根没有档位，另一种是有档位但都达不到目标 K。
           * 以前一律说「没有X口径的数据」，客户明明看到图集有，会以为系统坏了。
           */
          if (currentCount > 0) {
            return `按 ${conditions} 查过了，${modeName ? `${modeName}口径` : "这个口径"}下共 ${currentCount} 个档位，但没有满足目标的；`
              + `可以放宽传热系数，或者换一套系统我再查。`;
          }
          if (otherCount > 0) {
            return `这套系统${modeName ? `没有${modeName}口径的数据` : "这个口径没有数据"}，档位是按${otherName}口径标定的。`
              + `要我按${otherName}算一遍吗？直接说「按${otherName}算」就行。`;
          }
          return `${conditions ? `按 ${conditions} 查过了，` : "按你说的条件查过了，"}暂时没有能直接用的档位。`
            + `这套系统在两个口径下都没有可用档位，建议换一套系统；也可以放宽传热系数我再查一遍。`;
        })());
      // 客户要的是对比，就把推荐语换成对比结论
      if (compareNarrative)
        fullText = compareNarrative;
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    /**
     * 本轮条件确有推进（例如刚记下目标 K）时，直接用进度器给出的下一问回答。
     * 否则模型会自由发挥——实测出现过「状态已记下 K，回复还在问 0.30 是不是传热系数」，
     * 用户按提示回答反而把流程带偏。这里保证「状态推进」与「话术」同步。
     */
    if (selectionTurn?.applied && selectionTurn.followUp) {
      fullText = withRegionNote(selectionTurn.followUp);
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    if (canOfferCustomerHelp(content, domainDecision)) {
      try {
        const result = await generateCustomerAdvice(modelConfig.languageModel, content, messages, generation.controller.signal);
        if (result.answer) {
          fullText = result.answer; customerHelpComposed = true; streamUsage = result.usage;
          productAnswerAudit = { customerAdvice: result.audit, accepted: true, rejectedGuidanceNotExecuted: true };
          writeSse(reply, "delta", { text: fullText }); return;
        }
      } catch (error) {
        if (isAbortError(error)) throw error;
        request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "日常帮助暂不可用，保留原缺项提示");
      }
    }
    if (referenceQuery && "readOnly" in referenceQuery && referenceQuery.readOnly) {
      let referenceText = guideUnclearReply(referenceQuery.facts.canonicalAnswers[0]!, selectionTurn?.followUp);
      if (domainDecision?.reportPreparation) {
        const hint = reportNextStep(activeSolution, { formalCount: currentTaskState.lastReferenceLookup?.candidates.length ?? 0,
          hasReadOnlyReferences: !!currentTaskState.confirmedPageLookup });
        referenceText = `${hint}\n\n${referenceText}`;
      }
      if (adjustmentAnswer) referenceText = "changeContextVerified" in referenceQuery && referenceQuery.changeContextVerified
        ? adjustmentAnswer : `${adjustmentAnswer}\n\n${referenceText}`;
      if (!adjustmentAnswer && !("changeContextVerified" in referenceQuery && referenceQuery.changeContextVerified)
        && referenceQuery.facts.queryDiagnostics?.matchedCount === 0 && !referenceQuery.facts.query.unresolved?.length) {
        try {
          const response = await generateReferenceQueryNarrative(modelConfig.languageModel, referenceQuery.facts, generation.controller.signal);
          if (await app.redis.exists(stopKey) === 1) {
            generation.stopRequested = true; generation.stopReason = "USER"; generation.controller.abort();
            throw Object.assign(new Error("AI 回答已请求停止"), { name: "AbortError" });
          }
          if (response) {
            referenceText = response.answer ?? referenceText;
            streamUsage = response.usage;
            referenceFactCode = response.code;
            referenceAnswerAudit = response.audit;
          }
        } catch (error) {
          if (isAbortError(error)) throw error;
          referenceFactCode = "QUERY_NARRATIVE_UNAVAILABLE";
          request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "查询解释模型不可用，保留后端查询结论");
        }
      }
      fullText = referenceText;
      referencePages = referenceQuery.referencePages;
      agentSources = referenceQuery.sources;
      if (referencePages.length) writeSse(reply, "reference_pages", { referencePages });
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    if (referenceFacts?.query.unresolved?.length) {
      fullText = guideUnclearReply(referenceFacts.canonicalAnswers[0]!, selectionTurn?.followUp);
      writeSse(reply, "delta", { text: fullText });
      return;
    }
    const citations = pageReferences?.pages.length ? new KnowledgeReferenceCitationStream() : undefined;
    if (pageReferences?.answer !== undefined) {
      const visible = citations ? citations.push(pageReferences.answer, true) : pageReferences.answer;
      if (!referenceFacts) {
        fullText += visible;
        if (visible) writeSse(reply, "delta", { text: visible });
      }
      if (citations) {
        referencePages = citations.resolve(pageReferences.pages, pageReferences.citationOptionIds);
        // 这一轮已经出了对比表，再挂一遍推荐参数表只会让客户看到两份重复的表格
        if (referencePages.length && !storedComparison) writeSse(reply, "reference_pages", { referencePages });
      }
      return;
    }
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
      const visible = citations ? citations.push(delta) : delta;
      text += visible;
      if (!referenceFacts) {
        fullText += visible;
        if (visible) writeSse(reply, "delta", { text: visible });
      }
    }
    if (citations) {
      const tail = citations.push("", true);
      text += tail;
      fullText += tail;
      if (tail) writeSse(reply, "delta", { text: tail });
      referencePages = citations.resolve(pageReferences!.pages, pageReferences!.citationOptionIds);
      if (referencePages.length && !storedComparison) writeSse(reply, "reference_pages", { referencePages });
    }
    streamUsage = await result.usage;
    if (referenceFacts) {
      fullText = validateAnswerFacts(text, referenceFacts).passed ? text : guideUnclearReply(referenceFacts.canonicalAnswers[0]!, selectionTurn?.followUp);
      writeSse(reply, "delta", { text: fullText });
      referencePages = referenceQuery?.referencePages ?? [];
      if (referencePages.length) writeSse(reply, "reference_pages", { referencePages });
      agentSources = referenceQuery?.sources ?? null;
    }
    return text;
  };

  try {
    const waitingRun = waitingRunPreview ?? await getActiveAgentRun(app, conversation.id);
    const resumeModel = agentModel ?? runtime.primary;
    const explainUnavailableReference = async () => {
      if (activeSolution?.payload.selectedCandidateIds.length || activeSolution?.confirmedSnapshotId) return undefined;
      readOnlyAvailability ??= await explainReadOnlyReferenceAvailability({ ...solutionContext, userMessage: content,
        taskState: { ...currentTaskState, ...(readOnlyLookupBefore ? { confirmedPageLookup: readOnlyLookupBefore } : {}) },
        candidateQueryRevision: options.candidateQueryRevision });
      if (readOnlyAvailability) {
        // 仅恢复仍有效的原查询读取上下文，不刷新时效、不创建候选；旧会话缺查询时不猜补条件。
        if (readOnlyAvailability.lookup) taskDecision.state.confirmedPageLookup = readOnlyAvailability.lookup;
        onToolRoute("backend:reference_read");
      }
      return readOnlyAvailability?.answer;
    };
    const prepareReadOnlyPlan = async () => {
      if (activeSolution?.payload.selectedCandidateIds.length || activeSolution?.confirmedSnapshotId) return undefined;
      const plan = await prepareReferenceSchemeAnswer({ ...solutionContext, userMessage: content,
        taskState: { ...currentTaskState, ...(readOnlyLookupBefore ? { confirmedPageLookup: readOnlyLookupBefore } : {}) },
        candidateQueryRevision: options.candidateQueryRevision });
      if (!plan) return undefined;
      referencePlanSourceMessageId = plan.sourceMessageId;
      if (readOnlyLookupBefore) taskDecision.state.confirmedPageLookup = readOnlyLookupBefore;
      onToolRoute("backend:reference_plan");
      return plan.answer;
    };
    const rejectedReadOnlyAction = domainDecision?.intent === "CLARIFY" ? await explainUnavailableReference() : undefined;
    if (directReferenceReport) {
      onToolRoute("backend:reference_report");
      const reference = await generateReferenceSchemeReport({ ...reportContext,
        taskState: { ...taskDecision.state, ...(readOnlyLookupBefore ? { confirmedPageLookup: readOnlyLookupBefore } : {}) },
        candidateQueryRevision: options.candidateQueryRevision,
        onEvent: (event, data) => { if (event === "report_queued") onReportQueued(); writeSse(reply, event, data); } });
      fullText = reference.ok ? reference.summary! : reference.message;
      writeSse(reply, "delta", { text: fullText });
    } else if (rejectedReadOnlyAction) {
      fullText = rejectedReadOnlyAction;
      writeSse(reply, "delta", { text: fullText });
    } else if (solutionIntent) {
      if (solutionIntent.clarification) {
        actionAvailability = await explainCandidateAvailability({ ...solutionContext, userMessage: content, taskState: currentTaskState,
          candidateQueryRevision: options.candidateQueryRevision }, "ACTION");
        fullText = await prepareReadOnlyPlan() ?? actionAvailability?.answer ?? await explainUnavailableReference() ?? solutionIntent.clarification;
        if (actionAvailability) onToolRoute("backend:candidate_availability");
      }
      else {
        onToolRoute("backend:solution_action");
        try {
          const result = solutionIntent.action === "START_NEW"
            ? lookupRevision && currentTaskState.lastReferenceLookup?.candidates.length
              ? await activateSolutionFromLastLookup(solutionContext, lookupRevision, { action: "START_NEW" })
              : { solutionState: await startSolution(solutionContext, activeSolution?.version) }
            : (!editableSolution || solutionIntent.candidateIds?.some(id => !editableSolution.payload.candidates.some(item => item.candidate.candidateId === id)))
              && ["SELECT", "ADD", "SET_FINAL"].includes(solutionIntent.action)
              ? await activateSolutionFromLastLookup(solutionContext, lookupRevision ?? 0, { action: solutionIntent.action, candidateIds: solutionIntent.candidateIds, comparisonCandidateIds: solutionIntent.comparisonCandidateIds })
              : activeSolution && (editableSolution || ["REVISE", "CONFIRM"].includes(solutionIntent.action)) ? await actOnSolution(solutionContext, activeSolution.id, { action: solutionIntent.action,
                expectedVersion: activeSolution.version, candidateSetRevision: activeSolution.candidateSetRevision, candidateIds: solutionIntent.candidateIds, comparisonCandidateIds: solutionIntent.comparisonCandidateIds })
                : (() => { throw new AppError("SOLUTION_LOOKUP_REQUIRED", "请先查询或选择一个候选方案", 400); })();
          writeSse(reply, "solution_state", selectionTurn ? { ...result, selectionTask: selectionTaskForSse ?? selectionTurn.dto, selectionFollowUp: selectionTurn.followUp } : result);
          fullText = "comparison" in result && result.comparison ? solutionComparisonText(result.comparison as Parameters<typeof solutionComparisonText>[0])
            : solutionIntent.action === "CONFIRM" ? "最终方案已确认，方案快照已保存。"
            : solutionIntent.action === "SET_FINAL" ? `已将这套设为最终候选，参数如下，供你核对：\n${solutionSelectionSummary(result.solutionState.candidates.filter(item => result.solutionState.finalCandidateIds.includes(item.candidate.candidateId)).map(item => item.candidate))}\n确认无误后点击“确认生成方案”保存。`
            : solutionIntent.action === "START_NEW" ? "已开始新一轮方案选择。"
            : solutionIntent.action === "REVISE" ? "已开始新的方案调整，原确认快照保留。请明确要加入或移除的候选。"
            : `已更新方案选择，当前已选 ${result.solutionState.selectedCandidateIds.length} 个方案。${result.solutionState.conflicts.length ? "部分方案与当前条件冲突，请选择移除或保留用于比较。" : ""}\n${["SELECT", "ADD"].includes(solutionIntent.action) ? solutionSelectionSummary(result.solutionState.candidates.filter(item => result.solutionState.selectedCandidateIds.includes(item.candidate.candidateId)).map(item => item.candidate)) : ""}`;
          if (solutionIntent.chatReferenceRetention) {
            chatReferenceRetention = solutionIntent.chatReferenceRetention;
            fullText += `\n\n另外保留以下资料供当前对话核对；它们不属于正式备选，不会进入确认快照或PDF。\n${chatReferenceRetention.references.map(item => renderReferenceDataConflict(item.conflict)).join("\n\n")}`;
          }
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          fullText = await prepareReadOnlyPlan() ?? await explainUnavailableReference() ?? error.message;
        }
      }
      writeSse(reply, "delta", { text: fullText });
    } else if (domainDecision?.intent === "SOLUTION_ACTION") {
      // Parser的NONE/无动作不能回落自由回答，亦不能把当前候选推断为Final。
      const current = activeSolution?.projectId === conversation.projectId ? activeSolution : null;
      fullText = await prepareReadOnlyPlan() ?? await explainUnavailableReference() ?? solutionUnchangedAnswer(current ? { stage: current.stage, selectedCount: current.payload.selectedCandidateIds.length,
        finalCount: current.payload.finalCandidateIds.length, confirmedSnapshotId: current.confirmedSnapshotId } : null);
      writeSse(reply, "delta", { text: fullText });
    } else if (domainDecision?.semantic?.calculationRead) {
      onToolRoute("backend:calculation_read");
      progress.start("calculation_read");
      const { readConversationCalculation } = await import("./conversation-calculation.service.js");
      fullText = (await readConversationCalculation({ ...solutionContext, userMessage: content, taskState: taskDecision.state })).answer;
      progress.complete("calculation_read");
      writeSse(reply, "delta", { text: fullText });
    } else if (directCalculation) {
      onToolRoute("backend:thermal_calculate");
      progress.start("calculation");
      const { calculateConversationModel } = await import("./conversation-calculation.service.js");
      const calculated = await calculateConversationModel({ ...solutionContext, userMessage: content, taskState: taskDecision.state,
        onEvent: (event, data) => writeSse(reply, event, data) });
      progress.complete("calculation");
      fullText = calculated.answer;
      writeSse(reply, "delta", { text: fullText });
    } else if (priceAsk) {
      fullText = "您好，这边暂时没有可以核对的报价，没法给您单价。您可以说一下用在外墙还是屋面，以及材料、辅料和人工要不要算在一起。";
      writeSse(reply, "delta", { text: fullText });
    } else if (selectionHold || selectionRecommend) {
      await streamBody(runtime.primary);
    } else if (adviceResult) {
      if (!adviceResult.verified && domainDecision?.semantic?.reference.scope === "NONE"
        && domainDecision.semantic.adviceMode !== "OUTLINE" && !adviceQuery && !adviceResult.referencePages.length) {
        try {
          const composed = await generateCustomerAdvice(runtime.primary.languageModel, content, messages, generation.controller.signal);
          if (composed.answer) adviceResult.answer = composed.answer;
          productAnswerAudit = { customerAdvice: composed.audit, accepted: !!composed.answer };
          streamUsage = composed.usage;
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") throw error;
          request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "日常建议表达暂不可用，保留已核验回复");
        }
      }
      fullText = adviceResult.answer; referencePages = adviceResult.referencePages; agentSources = adviceResult.sources;
      emitSolutionAdvice(reply, adviceResult);
    } else if (directSolutionReport) {
      onToolRoute("backend:solution_report");
      const referenceContext = { ...reportContext,
        taskState: { ...taskDecision.state, ...(readOnlyLookupBefore ? { confirmedPageLookup: readOnlyLookupBefore } : {}) },
        candidateQueryRevision: options.candidateQueryRevision,
        onEvent: (event: string, data: unknown) => { if (event === "report_queued") onReportQueued(); writeSse(reply, event, data); } };
      const referenceInstead = await preferCurrentReadingReport(referenceContext, activeSolution);
      const generated = referenceInstead ? await generateReferenceSchemeReport(referenceContext)
        : await generateConfirmedSolutionReport({ ...reportContext, taskState: taskDecision.state, onEvent: (event, data) => {
        if (event === "report_queued") onReportQueued(); writeSse(reply, event, data);
      } }, taskDecision.state.selectedReportType, { hasReadOnlyReferences: !!readOnlyLookupBefore });
      if (!referenceInstead && !generated.ok && generated.code === "SOLUTION_SNAPSHOT_REQUIRED") {
        const reference = await generateReferenceSchemeReport(referenceContext);
        fullText = reference.ok ? reference.summary! : reference.message;
      } else fullText = generated.ok ? generated.summary! : generated.message;
      writeSse(reply, "delta", { text: fullText });
    } else if (complianceExplanation) {
      fullText = complianceExplanation.answer;
      agentSources = complianceExplanation.sources;
      if (agentSources.length) writeSse(reply, "sources", { sources: agentSources });
      writeSse(reply, "delta", { text: fullText });
    } else if (parameterRead) {
      fullText = parameterRead.answer;
      agentSources = parameterRead.sources;
      if (parameterRead.sources.length) writeSse(reply, "sources", { sources: parameterRead.sources });
      writeSse(reply, "delta", { text: fullText });
    } else if (directProductRead && productRead) {
      for(const item of productEvents) writeSse(reply,item.event,item.data);
      agentSources=productRead.sources;
      referencePages=productRead.referencePages ?? [];
      if(referencePages.length) writeSse(reply,"reference_pages",{referencePages});
      // 事实取得与解释组织分离：模型只按已核验事实组织表达，数值越界即回落仅事实回答。
      if(planProductAnswer({ needsClarification: productRead.needsClarification, facts: productRead.facts,
        modelAvailable: Boolean(runtime.primary?.languageModel) }) === "FACTS_ONLY"){
        fullText=productRead.answer;
        productFactCode=productRead.needsClarification?"CATALOG_SCOPE_UNRESOLVED":productRead.products.length?"CATALOG_FACTS_ONLY":"CATALOG_NO_MATCH";
      } else {
        try {
          const result = await generateProductNarrative(runtime.primary.languageModel, content, productRead.facts, generation.controller.signal);
          if (await app.redis.exists(stopKey) === 1) {
            generation.stopRequested = true; generation.stopReason = "USER"; generation.controller.abort();
            const stopError = new Error("AI 回答已请求停止"); stopError.name = "AbortError"; throw stopError;
          }
          streamUsage = await result.usage;
          const text = result.answer;
          fullText = text ?? productRead.answer;
          productFactCode = result.code;
          productAnswerAudit = result.audit;
        } catch (error) {
          if(error instanceof Error && error.name === "AbortError") throw error;
          request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "产品介绍回答模型不可用，回落仅事实回答");
          fullText = productRead.answer; productFactCode = "CATALOG_MODEL_UNAVAILABLE";
        }
      }
      // 模型将日常选材建议归入产品发现时，仍按本轮沟通目标回答，不用产品清单代替帮助。
      if (productRead.guidanceTurn && !productRead.needsClarification && productRead.facts.mode !== "TECHNICAL") {
        try {
          const result = await generateCustomerAdvice(runtime.primary.languageModel, content, messages, generation.controller.signal);
          if (result.answer && result.goal && (result.goal !== "GENERAL" || result.draftAccepted)) {
            fullText = result.answer; streamUsage = result.usage;
            productFactCode = "CUSTOMER_GUIDANCE_NO_ENGINEERING_CLAIMS";
            productAnswerAudit = { customerAdvice: result.audit, accepted: true, presentationGoal: result.goal, draftAccepted: result.draftAccepted };
          } else {
            productAnswerAudit = { productOverview: productAnswerAudit, customerAdvice: result.audit, accepted: false,
              presentationGoal: result.goal, draftAccepted: result.draftAccepted };
          }
        } catch (error) {
          if (isAbortError(error)) throw error;
          request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "选材建议表达暂不可用，保留事实介绍");
        }
      }
      writeSse(reply,"delta",{text:fullText});
    } else if (directDomainRead) {
      await streamBody(runtime.primary);
    } else if (pureExplanation) {
      await streamBody(runtime.primary);
    } else if (taskDecision.generateReportNow && reportAuthorized) {
      onToolRoute("backend:report");
      const resumeState = waitingRun?.status === "WAITING_USER_INPUT"
        ? await prepareResumeState(waitingRun, content, optionId, {
          optionIds: optionIds ?? selectedIds,
          selectedIds,
          selectionKind: selectionKind ?? waitingPreviewState?.waiting?.selectionKind,
          confirmAction: "GENERATE_REPORT"
        })
        : null;
      const selectedProductIdsForReport = [
        ...(taskDecision.state.selectedProductIds ?? []),
        ...(resumeState?.selectedComparison?.optionIds ?? [])
      ].filter((id, index, list) => list.indexOf(id) === index);
      const comparisonResult = isProductComparisonResult(resumeState?.selectedComparison?.comparisonResult)
        ? resumeState!.selectedComparison!.comparisonResult as ProductComparisonResult
        : isProductComparisonResult(waitingPreviewState?.waiting?.comparisonResult)
          ? waitingPreviewState!.waiting!.comparisonResult as ProductComparisonResult
          : isProductComparisonResult(taskDecision.state.comparisonContext)
            ? taskDecision.state.comparisonContext as unknown as ProductComparisonResult
            : null;
      if (comparisonResult && selectedProductIdsForReport.length >= 1) {
      writeSse(reply, "report_started", { conversationId: conversation.id });
      const generated = await confirmComparisonAndGenerateReport(app, {
        conversationId: conversation.id,
        projectId: conversation.projectId,
        selectedProductIds: selectedProductIdsForReport,
        userGoal: taskDecision.state.userGoal,
        confirmedRequirements: asComparisonContext(
          taskDecision.state.comparisonContext,
          comparisonResult,
          conversation.id,
          conversation.projectId,
          taskDecision.state.userGoal
        ).confirmedRequirements.map((item) => item.text),
        comparisonContext: asComparisonContext(
          taskDecision.state.comparisonContext,
          comparisonResult,
          conversation.id,
          conversation.projectId,
          taskDecision.state.userGoal
        ),
        comparisonResult,
        user,
        request
      });
      await saveConversationTaskState(app, conversation.id, {
        ...taskDecision.state,
        taskType: "REPORT_GENERATION",
        reportContextSnapshotId: generated.snapshotId,
        pendingSelection: undefined
      });
      if (waitingRun?.status === "WAITING_USER_INPUT") {
        await app.db.update(aiAgentRuns).set({
          status: "COMPLETED",
          assistantMessageId: assistantMessage.id,
          triggerMessageId: userMessage.id,
          stateJson: {
            ...(resumeState ?? parseAgentRunState(waitingRun.stateJson)),
            generateReportNow: true,
            selectedComparison: resumeState?.selectedComparison
          },
          finishedAt: new Date()
        }).where(eq(aiAgentRuns.id, waitingRun.id));
      }
      const confirmText = `已根据你确认的选择开始生成产品对比报告。报告编号：${generated.reportId}，正在生成中。`;
      fullText = confirmText;
      writeSse(reply, "delta", { text: confirmText });
      onReportQueued();
      writeSse(reply, "report_queued", {
        reportId: generated.reportId,
        taskId: generated.taskId,
        snapshotId: generated.snapshotId,
        status: generated.status,
        selectedProductIds: selectedProductIdsForReport
      });
      } else if (taskDecision.state.selectedReportType) {
      writeSse(reply, "report_started", { conversationId: conversation.id });
      const snapshot = await createReportContextSnapshot(app, {
        conversationId: conversation.id,
        projectId: conversation.projectId,
        reportType: taskDecision.state.selectedReportType,
        selectedProductIds: selectedProductIdsForReport,
        selectedKnowledgeSourceIds: taskDecision.state.confirmedKnowledgeSourceIds,
        userGoal: taskDecision.state.userGoal,
        createdById: user.id
      });
      const generated = await createReport(app, request, user, {
        reportType: taskDecision.state.selectedReportType,
        projectId: conversation.projectId,
        conversationId: conversation.id,
        contextOverlay: {
          snapshotId: snapshot.id,
          selectedProductIds: selectedProductIdsForReport,
          selectedKnowledgeSourceIds: taskDecision.state.confirmedKnowledgeSourceIds ?? [],
          referencePages: snapshot.referencePages ?? []
        }
      });
      await saveConversationTaskState(app, conversation.id, {
        ...taskDecision.state,
        taskType: "REPORT_GENERATION",
        reportContextSnapshotId: snapshot.id,
        pendingSelection: undefined
      });
      if (waitingRun?.status === "WAITING_USER_INPUT") {
        await app.db.update(aiAgentRuns).set({
          status: "COMPLETED",
          assistantMessageId: assistantMessage.id,
          triggerMessageId: userMessage.id,
          stateJson: {
            ...(resumeState ?? parseAgentRunState(waitingRun.stateJson)),
            generateReportNow: true,
            selectedUserSelection: resumeState?.selectedUserSelection
          },
          finishedAt: new Date()
        }).where(eq(aiAgentRuns.id, waitingRun.id));
      }
      const confirmText = `已开始生成报告，报告编号：${generated.reportId}，正在生成中。`;
      fullText = confirmText;
      writeSse(reply, "delta", { text: confirmText });
      onReportQueued();
      writeSse(reply, "report_queued", {
        reportId: generated.reportId,
        taskId: generated.taskId,
        snapshotId: snapshot.id,
        status: generated.status
      });
      } else if (!directDomainRead && waitingRun?.status === "WAITING_USER_INPUT" && resumeModel) {
        // 旧 CHOICE 等待态没有产品对比快照时，回落到 Resume，不二次发明 Approval
        const mappedResume = normalizeAllowedToolNames(waitingRun.allowedToolsJson);
        const resumeTools = mappedResume.length > 0 ? mappedResume : allowedTools;
        const resumeState = await prepareResumeState(waitingRun, content, optionId, {
          optionIds: optionIds ?? selectedIds,
          selectedIds,
          selectionKind,
          confirmAction
        });
        resumeState.system = system;
        await app.db.update(aiAgentRuns).set({
          status: "RUNNING",
          assistantMessageId: assistantMessage.id,
          triggerMessageId: userMessage.id,
          stateJson: resumeState
        }).where(eq(aiAgentRuns.id, waitingRun.id));
        const agentResult = await runAgentLoop({
          app, request, reply, user, conversation, runtime,
          agentModel: resumeModel,
          allowedTools: resumeTools,
          assistantMessageId: assistantMessage.id,
          agentRunId: waitingRun.id,
          abortSignal: generation.controller.signal,
          initialState: resumeState,
          taskState: taskDecision.state,
          domainDecision,
          reportAuthorization, onReportQueued, productReadIds,
          candidateQueryRevision: options.candidateQueryRevision,
          onToolRoute,
          onFactValidation,
          answerContract,
          userMessage: content
        });
        fullText = agentResult.text;
        streamUsage = agentResult.usage;
        agentSources = agentResult.sources;
        if (agentResult.referencePages?.length) referencePages = agentResult.referencePages;
        referencePages = agentResult.referencePages ?? referencePages;
        if (agentResult.finish === "WAITING_USER_INPUT") finishReason = "WAITING_USER_INPUT";
        if (agentResult.finish === "FAILED" && agentResult.error) throw agentResult.error;
        if (agentResult.finish === "CANCELLED") {
          generation.stopRequested = true;
          throw Object.assign(new Error("AI 回答已请求停止"), { name: "AbortError" });
        }
      }
    } else if (!directDomainRead && waitingRun?.status === "WAITING_USER_INPUT" && resumeModel) {
      const mappedResume = normalizeAllowedToolNames(waitingRun.allowedToolsJson);
      const resumeTools = mappedResume.length > 0 ? mappedResume : allowedTools;
      const previousChoice = parseAgentRunState(waitingRun.stateJson).selectedChoice;
      const resumeState = await prepareResumeState(waitingRun, content, optionId, {
        optionIds: optionIds ?? selectedIds,
        selectedIds,
        selectionKind,
        confirmAction
      });
      resumeState.system = system;
      if (
        resumeState.selectedChoice
        && conversation.projectId
        && resumeState.selectedChoice.optionId !== previousChoice?.optionId
      ) {
        await recordSolutionChoiceDecision(app, {
          projectId: conversation.projectId,
          conversationId: conversation.id,
          actor: user,
          choice: resumeState.selectedChoice,
          request
        }).catch((error) => request.log.warn({ err: error }, "方案选择记忆写入失败"));
      }
      await app.db.update(aiAgentRuns).set({
        status: "RUNNING",
        assistantMessageId: assistantMessage.id,
        triggerMessageId: userMessage.id,
        stateJson: resumeState
      }).where(eq(aiAgentRuns.id, waitingRun.id));
      writeSse(reply, "agent_status", { message: "正在根据你的选择继续任务…", runId: waitingRun.id });
      const agentResult = await runAgentLoop({
        app, request, reply, user, conversation, runtime,
        agentModel: resumeModel,
        allowedTools: resumeTools,
        assistantMessageId: assistantMessage.id,
        agentRunId: waitingRun.id,
        abortSignal: generation.controller.signal,
        initialState: resumeState,
        taskState: taskDecision.state,
        answerContract,
        domainDecision,
        reportAuthorization, onReportQueued, productReadIds,
        candidateQueryRevision: options.candidateQueryRevision,
        onToolRoute,
        onFactValidation,
        userMessage: content
      });
      fullText = agentResult.text;
      /**
       * 模型偶尔仍会回「这个 0.35 是不是传热系数？」——客户这句话本身就是明确数值。
       * 规则层已经不再反问，但模型会自己发挥，一追问整轮就停在这里（客户答「是」才继续）。
       * 这里兜底改写这一句：数值直接采纳，接着问算法。
       */
      if (/是不是传热(?:阻|系数)/.test(fullText)
        && /(?:^|[^\d])([01](?:\.\d{1,3})?)(?:[^\d]|$)/.test(content)
        && !/mm|毫米|平方|平米|层|米/.test(content)) {
        fullText = fullText.replace(/[^。？\n]*是不是传热(?:阻|系数)[？?]/g, "好的，传热系数记下了。接下来按当量算，还是分层算？");
        if (process.env.SEL_DEBUG) console.warn("K_CONFIRM_REWRITTEN", JSON.stringify({ content: content.slice(0, 20) }));
      }
      streamUsage = agentResult.usage;
      agentSources = agentResult.sources;
      if (agentResult.referencePages?.length) referencePages = agentResult.referencePages;
      if (agentResult.finish === "WAITING_USER_INPUT") finishReason = "WAITING_USER_INPUT";
      if (agentResult.finish === "FAILED" && agentResult.error) throw agentResult.error;
      if (agentResult.finish === "CANCELLED") {
        generation.stopRequested = true;
        throw Object.assign(new Error("AI 回答已请求停止"), { name: "AbortError" });
      }
    } else if (agentEnabled && agentModel) {
      const run = await createAgentRun(app, {
        conversation,
        user,
        triggerMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        allowedTools,
        model: agentModel.modelId,
        state: { system, messages, recentToolHashes: [], fullText: "", userVisibleText: "", internalStepText: "", sources: [] }
      });
      writeSse(reply, "agent_status", { message: "正在调用专业工具…", runId: run.id });
      const agentResult = await runAgentLoop({
        app, request, reply, user, conversation, runtime, agentModel, allowedTools,
        assistantMessageId: assistantMessage.id,
        agentRunId: run.id,
        abortSignal: generation.controller.signal,
        initialState: { system, messages, recentToolHashes: [], fullText: "", userVisibleText: "", internalStepText: "", sources: [] },
        taskState: taskDecision.state,
        answerContract,
        domainDecision,
        reportAuthorization, onReportQueued, productReadIds,
        candidateQueryRevision: options.candidateQueryRevision,
        onToolRoute,
        onFactValidation,
        userMessage: content
      });
      fullText = agentResult.text;
      /**
       * 模型偶尔仍会回「这个 0.35 是不是传热系数？」——客户这句话本身就是明确数值。
       * 规则层已经不再反问，但模型会自己发挥，一追问整轮就停在这里（客户答「是」才继续）。
       * 这里兜底改写这一句：数值直接采纳，接着问算法。
       */
      if (/是不是传热(?:阻|系数)/.test(fullText)
        && /(?:^|[^\d])([01](?:\.\d{1,3})?)(?:[^\d]|$)/.test(content)
        && !/mm|毫米|平方|平米|层|米/.test(content)) {
        fullText = fullText.replace(/[^。？\n]*是不是传热(?:阻|系数)[？?]/g, "好的，传热系数记下了。接下来按当量算，还是分层算？");
        if (process.env.SEL_DEBUG) console.warn("K_CONFIRM_REWRITTEN", JSON.stringify({ content: content.slice(0, 20) }));
      }
      streamUsage = agentResult.usage;
      agentSources = agentResult.sources;
      if (agentResult.referencePages?.length) referencePages = agentResult.referencePages;
      if (agentResult.finish === "WAITING_USER_INPUT") finishReason = "WAITING_USER_INPUT";
      if (agentResult.finish === "FAILED" && agentResult.error) throw agentResult.error;
      if (agentResult.finish === "CANCELLED") {
        generation.stopRequested = true;
        throw Object.assign(new Error("AI 回答已请求停止"), { name: "AbortError" });
      }
    } else {
      await streamBody(runtime.primary);
    }
  } catch (error) {
    if (agentEnabled) throw error;
    if (isAbortError(error) || generation.stopRequested || fullText !== "" || !runtime.fallback) {
      throw error;
    }
    originalFailedModel = runtime.primary.modelId;
    request.log.warn({ messageId: assistantMessage.id, originalFailedModel, fallbackModel: runtime.fallback.modelId }, "主模型调用失败，尝试备用模型");
    await streamBody(runtime.fallback);
    usedFallback = true;
  }

  if (finishReason === "WAITING_USER_INPUT") {
    const activeWait = await getActiveAgentRun(app, conversation.id);
    const waitState = activeWait ? parseAgentRunState(activeWait.stateJson) : null;
    if (isComparisonSelectionWait(waitState?.waiting) && waitState?.waiting?.comparisonResult) {
      await saveConversationTaskState(app, conversation.id, {
        ...taskDecision.state,
        taskType: "COMPARISON",
        comparisonContext: waitState.waiting.comparisonResult as unknown as Record<string, unknown>,
        pendingSelection: { type: "COMPARISON_SELECTION", selectionKind: "PRODUCT", multiple: true, optionIds: [] }
      });
    } else if (waitState?.waiting?.selectionKind === "KNOWLEDGE_SOURCE") {
      await saveConversationTaskState(app, conversation.id, {
        ...taskDecision.state,
        pendingSelection: {
          type: "USER_SELECTION",
          selectionKind: "KNOWLEDGE_SOURCE",
          multiple: true,
          optionIds: []
        },
        knowledgeSourceCandidateIds: (waitState.waiting.options ?? []).map((item) => item.id)
      });
    } else if (waitState?.waiting?.selectionKind === "REPORT_TYPE") {
      await saveConversationTaskState(app, conversation.id, {
        ...taskDecision.state,
        taskType: "REPORT_PREPARATION",
        pendingSelection: {
          type: "USER_SELECTION",
          selectionKind: "REPORT_TYPE",
          multiple: false,
          optionIds: []
        }
      });
    }
  }

  const actualModelId = usedFallback
    ? runtime.fallback!.modelId
    : (agentEnabled && agentModel ? agentModel.modelId : runtime.primary.modelId);
  try {
    if (await app.redis.exists(stopKey) === 1) {
      generation.stopRequested = true;
      generation.stopReason = "USER";
      const stopError = new Error("AI 回答已请求停止");
      stopError.name = "AbortError";
      throw stopError;
    }

    const doneSources = pageReferences?.authoritative ? [] : agentSources ?? (mapSources ?? toAiSources)(chunks);
    progress.sources(Array.isArray(doneSources) ? doneSources : []);
    progress.sources(referencePages.flatMap(value => {
      const page = (value as ReferencePageBlock).page;
      return page ? [{ title: page.documentTitle, pageLabel: page.pageLabel }] : [];
    }));
    const storedReferences = providedChunks !== undefined && options.loadPageReferences
      ? referencePages.map(value => storeReferencePageBlocks([value as ReferencePageBlock])[0])
      : await persistMessageReferencePages(app, referencePages, conversation.projectId);
    const currentSolution = solutionEnabled && !directAdvice ? await loadActiveSolution(solutionContext) : null;
    const solutionState = currentSolution && (solutionIntent || isEditableSolution(currentSolution)) ? solutionDto(currentSolution) : null;
    const lookupResult = taskDecision.state.lastReferenceLookup;
    const diagnosticQuery = domainDecision?.mutation === "QUERY" ? pageReferences?.query ?? referenceQuery?.facts.query ?? lookupResult?.query : lookupResult?.query;
    const diagnosticQueryBefore = domainDecision?.mutation === "QUERY" && (pageReferences?.readOnlyPageFacts || referenceFacts?.queryDiagnostics) ? readOnlyQueryBefore : queryBefore;
    const queryChangedFields = [...new Set([...Object.keys(diagnosticQueryBefore), ...Object.keys(diagnosticQuery ?? {})])]
      .filter(key => JSON.stringify((diagnosticQueryBefore as Record<string, unknown>)[key]) !== JSON.stringify((diagnosticQuery as Record<string, unknown> | undefined)?.[key]));
    // 候选历史仍可回看；零命中也更新展示归属，不能继续把旧候选称为本次命中。
    const latestResultQuery = domainDecision?.mutation === "QUERY"
      ? taskDecision.state.confirmedPageLookup?.requestQuery ?? taskDecision.state.confirmedPageLookup?.query : undefined;
    const referenceCandidates = selectionHold ? undefined : lookupResult?.candidateQueryRevision && (lookupResult.candidateQueryRevision !== lookupRevision || domainDecision?.mutation === "QUERY" || recommendNow)
      ? candidateResultDto(lookupResult, latestResultQuery) : undefined;
    const candidateAvailability = actionAvailability ?? (referenceQuery && "availability" in referenceQuery ? referenceQuery.availability : undefined);
    const constructionLayersVerified = referenceQuery && "constructionLayersVerified" in referenceQuery && referenceQuery.constructionLayersVerified;
    // 通用阅读服务的needsClarification也包括普通咨询/操作，不能据此证明有待查条件。
    const queryServiceClarification = Boolean(referenceQuery && "queryClarification" in referenceQuery && referenceQuery.queryClarification === true
      || parameterRead?.diagnostics?.missingTolerance || parameterRead?.diagnostics?.issues?.includes("NAME_UNRESOLVED")
      || parameterRead?.diagnostics?.issues?.includes("RESULT_OBJECT_UNRESOLVED")
      || !(referenceQuery && "changeContextVerified" in referenceQuery && referenceQuery.changeContextVerified)
        && (pageReferences?.queryDiagnostics ?? referenceFacts?.queryDiagnostics)?.issues.includes("IDENTITY_NOT_FOUND"));
    const currentPendingQuery = !customerHelpComposed && !candidateAvailability && (domainDecision?.intent === "CLARIFY" || queryServiceClarification
      || domainDecision?.pendingQuery && domainDecision.mutation === "NONE" && domainDecision.semantic?.relation === "CONTINUE"
        && (domainDecision.intent === "KNOWLEDGE_EXPLAIN" || domainDecision.intent === "GENERAL" || domainDecision.intent === "SOLUTION_ADVICE"))
      ? pendingNeedForAnswer(userMessage.id, content, domainDecision?.semantic, domainDecision?.pendingQuery, undefined, queryServiceClarification,
        domainDecision?.nameSuggestion, domainDecision?.queryValidationFields)
      : undefined;
    const keepProductContext = domainDecision?.productReadContext && domainDecision.mutation === "NONE"
      && domainDecision.semantic?.relation === "CONTINUE" && domainDecision.semantic.requestedEffect === "READ_ONLY";
    const conflictReadDiagnostics = pageReferences?.queryDiagnostics ?? referenceFacts?.queryDiagnostics;
    if (domainDecision?.mutation === "QUERY" && conflictReadDiagnostics?.dataConflicts?.length) {
      // 来源页展示会增加Knowledge范围；差异资料回读必须保存实际联合查询，不能以展示投影替代。
      taskDecision.state.referenceReportReadContext = currentConfirmedPageLookup({ query: pageReferences?.requestQuery
        ?? taskDecision.state.confirmedPageLookup?.requestQuery ?? diagnosticQuery,
        createdAt: new Date().toISOString(), sourceMessageId: assistantMessage.id, conversationId: conversation.id,
        userId: user.id, projectId: conversation.projectId, clientApp: conversation.clientApp }, conversation);
    }
    const carryReferenceReportRead = domainDecision?.mutation === "QUERY" || (domainDecision?.semantic?.relation === "CONTINUE"
      || domainDecision?.semantic?.reportSource && domainDecision.semantic.relation !== "SWITCH_TOPIC" && domainDecision.semantic.relation !== "CANCEL")
      && (domainDecision.semantic.intent === "REPORT_REQUEST" || domainDecision.semantic.intent === "SOLUTION_ACTION");
    const metadata = {
      queryScope: { id: conversation.id, userId: user.id, projectId: conversation.projectId, clientApp: conversation.clientApp },
      ...(carryReferenceReportRead && taskDecision.state.referenceReportReadContext
        ? { referenceReportReadContext: taskDecision.state.referenceReportReadContext } : {}),
      ...(referenceCandidates ? { candidateQueryRevision: referenceCandidates.queryRevision } : {}),
      ...(solutionState ? { solutionStateId: solutionState.id, candidateSetRevision: solutionState.candidateSetRevision,
        selectedCandidateIds: solutionState.selectedCandidateIds, solutionStage: solutionState.stage } : {}),
      reasoningMode: conversation.reasoningMode,
      reasoning: runtime.reasoning,
      backendDecision: {
        taskType: taskDecision.state.taskType,
        source: taskDecision.source,
        answerContract,
        domainIntent: domainDecision?.intent,
        mutation: domainDecision?.mutation,
        referenceScope: domainDecision?.referenceScope,
        goal: domainDecision?.intent,
        relation: domainDecision?.semantic?.relation ?? (domainDecision?.pendingQuery && domainDecision.intent === "CLARIFY" ? "CONTINUE" : undefined),
        adviceMode: domainDecision?.semantic?.adviceMode,
        patch: domainDecision?.semantic?.constraintPatch.map(patch => ({ field: patch.field, op: patch.op })),
        policyReason: domainDecision?.policyReason,
        requestedEffect: domainDecision?.semantic?.requestedEffect ?? (domainDecision?.pendingQuery && domainDecision.intent === "CLARIFY" && domainDecision.mutation === "NONE" ? "READ_ONLY" : undefined),
        semanticConfidence: domainDecision?.semantic?.confidence,
        semanticEvidence: domainDecision?.semantic?.evidence,
        effectRequest: domainDecision?.semantic?.effectRequest,
        semanticReference: domainDecision?.semantic?.reference,
        queryContextMessageId: domainDecision?.queryContextMessageId,
        pendingQueryContractVersion: 1,
        queryNeedsClarification: !!currentPendingQuery && (queryServiceClarification || domainDecision?.intent === "CLARIFY"),
        pendingQueryNeed: currentPendingQuery,
        guidanceContext: domainDecision?.guidanceContext,
        constructionUse: domainDecision?.constructionUse,
        nameBindings: domainDecision?.nameBindings,
        referenceReadQuery: referenceQuery && "readQuery" in referenceQuery ? referenceQuery.readQuery : undefined,
        factRead: domainDecision?.semantic?.factRead,
        pageQuery: domainDecision?.semantic?.pageQuery,
        parameterQuery: parameterRead?.query,
        parameterQueryDiagnostics: parameterRead?.diagnostics,
        parameterReadContext: domainDecision?.intent === "CLARIFY" || domainDecision?.intent === "KNOWLEDGE_EXPLAIN"
          ? domainDecision.parameterReadContext : undefined,
        parameterExplanationOfMessageId: parameterExplanation?.explanationOfMessageId,
        productQueryDiagnostics: productRead?.diagnostics ?? (domainDecision?.productNameSuggestions
          ? { scope: domainDecision.productNameSuggestions.query, reason: "NAME_UNRESOLVED",
            suggestions: domainDecision.productNameSuggestions.options.map(name => ({ name, matchedName: name })) }
          : keepProductContext && domainDecision?.productReadContext
          ? { scope: domainDecision!.productReadContext!.query, reason: "CONTINUATION_PENDING" } : undefined),
        productAnswerFacts: productRead?.facts,
        productParameterFocus: productRead?.parameterFocus ?? (keepProductContext ? domainDecision!.productReadContext?.parameterFocus : undefined),
        productAnswer: productAnswerAudit,
        productContextCreatedAt: keepProductContext ? domainDecision!.productReadContext?.createdAt : undefined,
        queryResultMode: domainDecision?.queryResultMode,
        referenceRevision: lookupRevision,
        queryChanged: Boolean(referenceCandidates) || domainDecision?.mutation === "QUERY" && queryChangedFields.length > 0,
        toolRoute: [...toolRoutes],
        toolUsage: { thermal: toolRoutes.has("thermal"), knowledge: toolRoutes.has("search_knowledge") || toolRoutes.has("backend:knowledge"),
          report: toolRoutes.has("generate_report") || toolRoutes.has("backend:report") || toolRoutes.has("backend:solution_report") },
        reportQueued,
        compliance: referenceQuery && "compliance" in referenceQuery ? referenceQuery.compliance : undefined,
        complianceReadContext: complianceExplanation?.context,
        candidateAvailability,
        ...(chatReferenceRetention ? { chatReferenceRetention: { ...chatReferenceRetention, usage: "CHAT_ONLY" } } : {}),
        queryLifecycle: diagnosticQuery?.queryMode,
        queryChangedFields,
        referenceQueryRevisionBefore: lookupRevision,
        referenceQueryRevisionAfter: lookupResult?.candidateQueryRevision,
        candidateIdList: typeof complianceResult?.candidateId === "string" ? [complianceResult.candidateId]
          : referenceQuery ? [...referenceQuery.facts.candidates, ...(referenceQuery.facts.nearbyCandidates ?? []), ...(referenceQuery.facts.identityMatchedButMetricFailed ?? [])].map(candidate => candidate.id)
          : domainDecision?.mutation === "QUERY" || domainDecision?.mutation === "CALCULATE" ? lookupResult?.candidates.map(candidate => candidate.id) ?? []
          : adviceResult?.candidates.map(candidate => candidate.id) ?? solutionIntent?.candidateIds ?? (solutionIntent ? currentSolution?.payload.finalCandidateIds ?? [] : []),
        candidateSnapshotSource: [...new Set(lookupResult?.candidates.map(candidate => candidate.sourceType === "CALCULATED" ? "CALCULATED" : `${candidate.sourceType ?? "REFERENCE"}:${candidate.referenceKind ?? "THERMAL_ROW"}`) ?? [])],
        referencePageIds: [...new Set(referencePages.flatMap(value => {
          const page = (value as ReferencePageBlock).page;
          const pageId = page?.pageId ?? (value as { pageId?: string }).pageId;
          return pageId ? [pageId] : [];
        }))],
        solutionStateMutated: Boolean(domainDecision && domainDecision.mutation !== "NONE" && (activeSolution?.id !== currentSolution?.id || activeSolution?.version !== currentSolution?.version)),
        parserSource: domainDecision?.parserSource,
        queryParserSource: lookupResult?.query.parserSource,
        factValidationCode: complianceExplanation ? "COMPLIANCE_SOURCE_EXPLANATION_ONLY" : candidateAvailability ? candidateAvailability.validationCode : parameterExplanation ? "PARAMETER_DIAGNOSTICS_ONLY" : parameterRead ? "PARAMETER_SERVICE_FACTS_ONLY" : domainDecision?.intent === "CLARIFY" ? "NOT_EVALUATED_CLARIFICATION" : factReadResult ? factReadResult.validationCode : complianceResult ? complianceResult.status === "CHECKED" ? "COMPLIANCE_VERIFIED" : "COMPLIANCE_NOT_DETERMINED"
          : adviceResult ? adviceResult.verified ? "ADVICE_REFERENCE_VERIFIED" : "ADVICE_REFERENCE_UNAVAILABLE"
          : productRead && directProductRead ? productFactCode ?? "CATALOG_VERIFIED" : constructionLayersVerified ? "PUBLISHED_CONSTRUCTION_LAYERS_VERIFIED" : pageReferences?.queryDiagnostics || referenceFacts?.queryDiagnostics ? referenceFactCode ?? "REFERENCE_QUERY_VERIFIED" : referenceFacts ? validateAnswerFacts(fullText, referenceFacts).code : agentFactValidationCode ?? "NOT_EVALUATED",
        referenceQueryDiagnostics: pageReferences?.queryDiagnostics ?? referenceFacts?.queryDiagnostics,
        referenceDataConflicts: candidateAvailability?.diagnostics?.dataConflicts
          ?? pageReferences?.queryDiagnostics?.dataConflicts ?? referenceFacts?.queryDiagnostics?.dataConflicts,
        ...(referenceAnswerAudit ? { referenceAnswer: referenceAnswerAudit } : {}),
        candidateIds: adviceResult?.candidates.map(candidate => candidate.id) ?? referenceQuery?.facts.candidates.map(candidate => candidate.id),
        sourcePageIds: [...new Set((adviceResult?.candidates ?? referenceQuery?.facts.candidates ?? []).map(candidate => candidate.sourcePageId).filter(Boolean))],
        factValidation: candidateAvailability ? candidateAvailability.validationCode : domainDecision?.intent === "CLARIFY" ? undefined : constructionLayersVerified ? "PUBLISHED_CONSTRUCTION_LAYERS_VERIFIED" : pageReferences?.queryDiagnostics || referenceFacts?.queryDiagnostics ? "REFERENCE_QUERY_VERIFIED" : referenceFacts ? validateAnswerFacts(fullText, referenceFacts).code : undefined,
        intent: answerContract === "THERMAL" && isThermalComplianceIntent(content) ? "COMPLIANCE"
          : answerContract === "REFERENCE_LOOKUP" || answerContract === "THERMAL" ? answerContract : taskDecision.state.taskType
      },
      capabilities,
      allowedTools,
      agentEnabled,
      finishReason,
      // 对比轮已经出了对比表、报告轮已经出报告，再挂一份推荐参数表只会重复
      ...(storedReferences.length > 0 && !storedComparison && !reportQueued ? { referencePages: storedReferences } : {}),
      ...(storedComparison ? { materialComparison: storedComparison } : {}),
      /**
       * 把这一轮的条件一起存进消息。
       * 前端「按你前面提供的 XX，有下面这些推荐」原来读的是全局选型状态，
       * 切换会话时状态还没刷新，就会把上一个项目的城市贴到这条推荐上。
       */
      ...(selectionTaskForSse ? {
        selectionSnapshot: {
          regionName: selectionTaskForSse.regionName ?? null,
          regionCode: selectionTaskForSse.regionCode ?? null,
          buildingType: selectionTaskForSse.buildingType ?? null,
          systemNames: [...new Set((selectionTaskForSse.parts ?? []).flatMap(part => part.systemScopeNames ?? []))],
          // 重算某个中间轮次时要能精确还原当时的条件，所以把部位级条件一起存下来
          parts: (selectionTaskForSse.parts ?? []).map(part => ({
            applicationPart: part.applicationPart,
            systemScope: [...(part.systemScope ?? [])],
            systemScopeNames: [...(part.systemScopeNames ?? [])],
            targetK: part.targetK ?? null,
            calculationMode: part.calculationMode ?? null
          })),

        }
      } : {}),
      ...(progress.getSteps().length > 0 ? { processingSteps: progress.getSteps() } : {}),
      ...(referencePlanSourceMessageId ? { referencePlanSourceMessageId } : {}),
      ...(readOnlyAvailability ? { readOnlyReferenceSourceMessageId: readOnlyAvailability.sourceMessageId,
        readOnlyReferencePageIds: readOnlyAvailability.pageIds, readOnlyReferenceValidation: readOnlyAvailability.validationCode } : {}),
      ...(usedFallback ? { fallbackUsed: true, originalFailedModel, actualModel: actualModelId } : {})
    };
    await app.db.transaction(async (tx) => {
      await tx.update(aiMessages).set({
        content: fullText,
        status: "COMPLETED",
        tokenInput: streamUsage?.inputTokens,
        tokenOutput: streamUsage?.outputTokens,
        reasoningTokens: streamUsage?.outputTokenDetails?.reasoningTokens,
        durationMs: Date.now() - startedAt,
        finishedAt: new Date(),
        metadata
      }).where(and(
        eq(aiMessages.id, assistantMessage.id),
        inArray(aiMessages.status, ["PENDING", "STREAMING"])
      ));
      await tx.update(aiConversations)
        .set({ updatedAt: new Date(), lastMessageAt: new Date() })
        .where(eq(aiConversations.id, conversation.id));
      await writeAuditLog({
        db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
        action: AUDIT_ACTIONS.AI_MESSAGE_SENT, targetType: "ai_message", targetId: userMessage.id,
        afterJson: {
          assistantMessageId: assistantMessage.id,
          model: actualModelId,
          retrievalCount: chunks.length,
          fallbackUsed: usedFallback
        }
      });
    });
    if (providedChunks === undefined && domainDecision) {
      taskDecision.state = advanceAdviceBusinessContext(taskDecision.state, conversation, domainDecision.intent, content, fullText, Date.now(), adviceResult?.verified, domainDecision);
      await saveConversationTaskState(app, conversation.id, taskDecision.state);
    }
    // 记录本次回答引用的材料对比规则（审计，含快照）
    if (comparisonRules.length > 0) {
      await logComparisonRuleUsage(app, user, {
        conversationId: conversation.id,
        messageId: assistantMessage.id,
        rules: comparisonRules
      });
    }
    // 首条用户消息回答完成后异步生成会话标题（仅未命名会话，Worker 内再做条件写入）
    if (conversation.title == null) {
      const [userMessageCount] = await app.db.select({ value: count() }).from(aiMessages)
        .where(and(eq(aiMessages.conversationId, conversation.id), eq(aiMessages.role, "USER")));
      if ((userMessageCount?.value ?? 0) === 1) {
        await app.queues.aiTitleGeneration.add("conversation_title", { conversationId: conversation.id });
      }
    }
    streamFinished = true;
    progress.complete("composing");
    /**
     * 同revision的展示归属也可能因零命中变化；使用现有事件让H5即时更新，不能只放在done附件。
     *
     * 对比轮和报告轮不推候选表：这两轮已经有各自的表（材质对比 / 报告卡片），
     * 落库时（storedReferences）本来就跳过了，只在实时推送里推会让「刚生成」和
     * 「从历史记录进来」看到两种画面——客户会以为历史记录丢了东西。
     */
    if (referenceCandidates && shouldPushSelectionTables({ hasPayload: true, storedComparison, reportQueued })) {
      writeSse(reply, "reference_candidates", referenceCandidates);
      // 选型结果也要能看原版参考页表格（含“查看参考页 / 全屏看表格”）
      // 把真实筛选过程写进思考链：客户能直接看到用了什么条件、筛掉多少、留下什么
      if (referenceCandidates.candidates.length) {
        const firstPart = selectionTaskForSse?.parts?.[0];
        const constructionCount = new Set(referenceCandidates.candidates.map(item => item.constructionCode).filter(Boolean)).size;
        const values = referenceCandidates.candidates.map(item => Number(item.kValue)).filter(value => Number.isFinite(value));
        const limit = firstPart?.targetK;
        const range = values.length ? `，K ${Math.min(...values).toFixed(3)}~${Math.max(...values).toFixed(3)}` : '';
        const partName = firstPart?.applicationPart === "ROOF" ? "屋面" : "外墙";
        const modeName = firstPart?.calculationMode === "LAYERED" ? "分层计算" : firstPart?.calculationMode === "EQUIVALENT" ? "当量计算" : "未指定口径";
        const limitText = limit == null ? "" : `≤${Number(limit).toFixed(2)}`;
        const kSource = firstPart?.targetKSource === "STANDARD_DERIVED" ? "（标准限值带出）" : firstPart?.targetKSource === "USER_INPUT" ? "（你指定的要求）" : "";
        // 标准依据：客户是专业人士，限值要能说出是哪本标准、哪一条
        let basis = "";
        if (selectionTaskForSse?.regionCode) {
          try {
            const [row] = await app.db.select({ basisName: thermalStandardLimits.basisName, clauseRef: thermalStandardLimits.clauseRef, limit: thermalStandardLimits.limitKValue })
              .from(thermalStandardLimits)
              .where(and(eq(thermalStandardLimits.regionCode, selectionTaskForSse.regionCode),
                firstPart?.applicationPart === "ROOF" ? eq(thermalStandardLimits.applicationPart, "ROOF") : eq(thermalStandardLimits.applicationPart, "EXTERNAL_WALL"),
                selectionTaskForSse.buildingType === "RESIDENTIAL" ? eq(thermalStandardLimits.buildingType, "RESIDENTIAL") : eq(thermalStandardLimits.buildingType, "PUBLIC")))
              .limit(1);
            if (row?.basisName)
              basis = `，依据《${row.basisName}》${row.clauseRef ? ` ${row.clauseRef}` : ""}`;
          }
          catch { /* 限值缺失不影响推荐，只是少一句依据 */ }
        }
        const changed = /改成|改为|换成|调整成|换成这个|重新算|改一下/.test(String(userMessage?.content ?? ""));
        progress.start("criteria");
        progress.complete("criteria", `${changed ? "已按你刚更新的条件重新核对：" : "已确认条件："}${selectionTaskForSse?.regionName ?? "本地区"} · ${selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "居住建筑" : "公共建筑"} · ${partName} · 目标 K${limitText}${kSource}${basis} · ${modeName}`);
        progress.start("recommend");
        const thinnest = [...referenceCandidates.candidates].sort((left, right) => Number(left.thicknessMm) - Number(right.thicknessMm))[0];
        const reason = thinnest && limit != null
          ? `在 K${limitText} 达标的前提下，最薄的合格档是 ${thinnest.thicknessMm}mm（K=${Number(thinnest.kValue).toFixed(3)}），用料最省；后面更厚的档位余量更大，可按造价或施工习惯再选。`
          : "下列档位均满足当前条件，厚度越大传热系数越低、余量越大。";
        progress.complete("recommend", `共 ${constructionCount} 套构造、${referenceCandidates.candidates.length} 个档位满足条件${range}。${reason}`);
      }
      // 选型参考页：不论 referencePages 之前是否为空都要落库，
      // 因为 storedReferences 在上面就已经算完，这里是唯一能补进去的时机。
      {
        try {
          // kValue 一起传：屋面页只能靠 K 值区分当量/分层，少了它就挑不出对应口径的页
          // systemName 一起传：构造编号在不同图集里会重号，重号时靠体系名挑对页
          const picked = referenceCandidates.candidates.map(item => ({ constructionCode: item.constructionCode, thicknessMm: item.thicknessMm, kValue: item.kValue, systemName: item.systemName }));
          const { referencePagesByConstructionCodes } = await import("./ai-reference-pages.service.js");
          const pages = await referencePagesByConstructionCodes(app, picked, conversation.projectId ?? null);
          console.warn("SEL_REF_PAGES", JSON.stringify({ count: pages.length, hadReferencePages: referencePages.length }));
          if (pages.length) {
            /**
             * 对比轮 / 报告轮不补推参考页：这两轮已经有对比表或报告卡片，
             * 而且下面回写 metadata 时本来就跳过了。以前只跳过回写、漏了这一句推送，
             * 于是「刚生成」能看到推荐表格、从历史记录进来就没了——同一个回答两种画面。
             */
            if (!referencePages.length && shouldPushSelectionTables({ hasPayload: true, storedComparison, reportQueued })) {
              referencePages = pages;
              writeSse(reply, "reference_pages", { referencePages: pages });
            }
            for (const block of pages) {
              try {
                const stored = storeReferencePageBlocks([block as never]);
                if (stored[0]) storedReferences.push(stored[0] as never);
              }
              catch (error) {
                console.warn("STORE_REF_FAIL", String((error as Error)?.message ?? error));
              }
            }
            console.warn("SEL_REF_STORED", storedReferences.length);
            /**
             * 消息的 COMPLETED 落库发生在本段之前，metadata 里那时还没有参考页。
             * 这里补一次回写，否则历史记录里永远看不到这块表格。
             */
            // 对比轮和报告轮已经有各自的表，不要把推荐参数表再补回去
            try {
              if (storedComparison || reportQueued) { if (process.env.SEL_DEBUG) console.warn("SEL_REF_SKIP", "对比/报告轮"); }
              else {
              const [row] = await app.db.select({ metadata: aiMessages.metadata }).from(aiMessages)
                .where(eq(aiMessages.id, assistantMessage.id)).limit(1);
              const merged = { ...((row?.metadata as Record<string, unknown> | null) ?? {}), referencePages: storedReferences };
              await app.db.update(aiMessages).set({ metadata: merged }).where(eq(aiMessages.id, assistantMessage.id));
              console.warn("SEL_REF_PATCHED", storedReferences.length);
              }
            }
            catch (error) {
              console.warn("SEL_REF_PATCH_FAIL", String((error as Error)?.message ?? error));
            }
          }
        } catch (error) {
          request.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "选型参考页加载失败");
        }
      }
    }
    writeProgress(reply, "completed", finishReason === "WAITING_USER_INPUT" ? "需要你确认后继续" : "回答整理完成");
    writeSse(reply, "done", {
      messageId: assistantMessage.id,
      conversationId: conversation.id,
      finishReason,
      usage: {
        inputTokens: streamUsage?.inputTokens,
        outputTokens: streamUsage?.outputTokens,
        reasoningTokens: streamUsage?.outputTokenDetails?.reasoningTokens
      },
      model: { id: actualModelId },
      promptVersion: { id: runtime.promptVersionId, version: runtime.promptVersionNumber },
      ...(solutionState ? { solutionState } : {}),
      ...(referenceCandidates ? { referenceCandidates } : {}),
      sources: doneSources,
      ...(referencePages.length > 0 ? { referencePages } : {}),
      latencyMs: Date.now() - startedAt
    });
    if (built.droppedEarlyMessages || finishReason === "COMPLETED") {
      void updateConversationSummary(app, conversation.id, {
        force: finishReason === "COMPLETED" && agentEnabled,
        droppedEarlyMessages: built.droppedEarlyMessages
      }).catch((error) => request.log.warn({ err: error }, "会话摘要更新失败"));
    }
    void scheduleConversationMaintenance(app, conversation.id);
    if (conversation.projectId && finishReason === "COMPLETED") {
      void refreshProjectMemoryFromConversation(app, conversation.id, user, request)
        .catch((error) => request.log.warn({ err: error }, "项目记忆提取失败"));
    }
  } catch (error) {
    const stopRequested = generation.stopRequested || (await app.redis.exists(stopKey).catch(() => 0)) === 1 || isAbortError(error);
    if (stopRequested) {
      progress.interrupt("stopped");
      request.log.info({ messageId: assistantMessage.id }, "AI 回答已停止");
      await cancelAgentRunsForAssistantMessage(app, assistantMessage.id, "用户取消");
      await app.db.transaction(async (tx) => {
        await tx.update(aiMessages).set({
          content: fullText,
          status: "STOPPED",
          stopReason: generation.stopReason ?? "USER",
          durationMs: Date.now() - startedAt,
          finishedAt: new Date(),
          metadata: {
            reasoningMode: conversation.reasoningMode,
            reasoning: runtime.reasoning,
            ...(usedFallback ? { fallbackUsed: true, originalFailedModel, actualModel: actualModelId } : {})
          }
        }).where(and(
          eq(aiMessages.id, assistantMessage.id),
          inArray(aiMessages.status, ["PENDING", "STREAMING", "STOPPED"])
        ));
        await tx.update(aiConversations)
          .set({ updatedAt: new Date(), lastMessageAt: new Date() })
          .where(eq(aiConversations.id, conversation.id));
        await writeAuditLog({
          db: tx, request, actor: user, projectId: conversation.projectId ?? undefined,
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
          reasoningTokens: streamUsage.outputTokenDetails?.reasoningTokens
        } : undefined
      });
    } else {
      progress.interrupt("error");
      const aiError = error instanceof AiError ? error : toAiError(error);
      request.log.error({ err: error, requestId }, "AI 回复生成失败");
      const activeRun = await getActiveAgentRun(app, conversation.id);
      if (activeRun?.status === "RUNNING") await failAgentRun(app, activeRun.id, aiError);
      await app.db.update(aiMessages).set({
        content: fullText,
        status: "FAILED",
        errorMessage: aiError.message,
        errorCode: aiError.code,
        requestId,
        durationMs: Date.now() - startedAt,
        finishedAt: new Date()
      }).where(and(
        eq(aiMessages.id, assistantMessage.id),
        inArray(aiMessages.status, ["PENDING", "STREAMING"])
      ));
      writeSse(reply, "error", {
        code: aiError.code,
        message: aiError.message,
        requestId,
        retryable: aiError.retryable
      });
    }
  } finally {
    streamFinished = true;
    reply.raw.off?.("close", onClientClose);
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
    const stopped = preparationStream?.generation.stopRequested || isAbortError(error);
    if (!stopped) await failPendingGenerationMessage(app, createdAssistantMessageId, error);
    else if (createdAssistantMessageId) await app.db.update(aiMessages).set({ status: "STOPPED", stopReason: preparationStream?.generation.stopReason ?? "USER", finishedAt: new Date() })
      .where(and(eq(aiMessages.id, createdAssistantMessageId), inArray(aiMessages.status, ["PENDING", "STREAMING"])));
    await releaseQuota();
    if (preparationStream) {
      preparationStream.progress.interrupt(stopped ? "stopped" : "error");
      preparationStream.cleanup();
      await app.redis.del(preparationStream.stopKey);
      if (stopped) writeSse(reply, "stopped", { messageId: createdAssistantMessageId, content: "" });
      else {
        const aiError = error instanceof AiError ? error : toAiError(error);
        writeSse(reply, "error", { code: aiError.code, message: aiError.message, requestId, retryable: aiError.retryable });
      }
      reply.raw.end();
      return;
    }
    throw error;
  }
}

export { resolveProjectContext } from "./ai-project-profile.js";
