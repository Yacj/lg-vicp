import { calculateCustomConstruction, formatCustomResult, missingHint, parseCustomLayers } from "../thermal/custom-construction-calculation.js";
import { solutionSelectionSummary } from "./solution-selection-summary.js";
import { reportNextStep } from "./report-next-step.js";
import { renderReferenceDataConflict } from "../../shared/reference-data-conflict.js";
import { displayThickness, plateThicknessFor } from "../../shared/insulation-plate.js";
import { filterTraditionalMaterialsByMessage, TRADITIONAL_MATERIALS, VICP_BASELINE } from "../../shared/traditional-materials.js";
import { parseThicknessRecalcIntent, parseThicknessRecalcLoose } from "../thermal/parse-thickness-recalc.js";
import { resolveDomainTurn } from "./ai-domain-turn-decision.service.js";
import { expandBusinessAliases } from "../selection/selection-turn.service.js";
import { absorbCustomerSelection, applySelectionDeltaTurn, customerPreviouslyNamedSystem, type AbsorbSelectionResult } from "../selection/selection-turn.service.js";
import { parseExplicitTargetK } from "../selection/selection-target-k-parse.js";
import { describeThicknessBound } from "../selection/selection-thickness-parse.js";
import { applySelectionTaskPatch, loadActiveTask } from "../selection/selection-task.service.js";
import { pickThicknessFirstOptions } from "../selection/thickness-first-answer.js";
import { systemFamilyOptions } from "../selection/system-families.js";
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
import { and, asc, count, desc, eq, inArray, isNull, like, lte, sql } from "drizzle-orm";
import { env } from "../../config/env.js";
import { readConsumableReferencePages, toReferencePageBlock } from "./ai-reference-pages.service.js";
import { aiAgentRuns, aiConversations, aiMessageAttachments, aiMessages, constructionSchemes, insulationSystems, knowledgeDocumentVersions, knowledgePages, projects, systemThicknessRules, thermalReferenceRows, thermalStandardLimits } from "../../db/schema.js";
import { AI_SCENES, AUDIT_ACTIONS } from "../../shared/constants.js";
import { AiError, toAiError } from "../../shared/ai-errors.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { ConflictError, NotFoundError, TooManyRequestsError } from "../../shared/errors.js";
import { canViewProject } from "../../shared/permissions.js";
import { formatInsulationSystemContext, formatThermalCapabilityContext } from "../../shared/prompt-assembly.js";
import { isReferenceLookupIntent, isThermalComplianceIntent, resolveAnswerContract } from "../../shared/ai-answer-contract.js";
import { isIdentityOrCapabilityQuestion } from "../../shared/identity-question.js";
import { productRecommendationAsk, shouldAppendRecommendationAsk } from "./product-recommendation-ask.js";
import { groupCandidateBars } from "./comparison-bars.js";
import { stripInternalReviewNotes } from "../../shared/customer-facing-notes.js";
import { buildMaterialComparisonPayload, loadTraditionalMaterials, resolveFixedResistance, type MaterialComparisonPayload } from "../comparison/material-comparison.service.js";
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
import { diagnoseSolutionReportBlock, generateSolutionSchemeReport } from "./solution-scheme-report.service.js";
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
import { findAlternativeSystem } from "../selection/system-alternative.js";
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
/**
 * 从客户这句话里认构造编号（外墙A1-3 / A1-3）。
 * 默认只算默认构造（A1-1），客户明确点名别的编号才放开——这是客户提的口径，
 * 因为其它构造主墙体导热系数低，容易算出更薄却不符合工程实际的结果。
 */
/**
 * 候选表格只画默认构造。
 *
 * 图集一页并排 A1-1~A1-4 四套构造，全画出来客户找不到重点；
 * 系统默认也只算 A1-1（其余构造基层导热系数低，容易被误选）。
 * 表格数据走的是 pageReferences（不是 referenceQuery），所以过滤必须挂在这里。
 */
let defaultCodeCache: { key: string, codes: Set<string>, at: number } | null = null
async function loadDefaultSchemeCodeSet(db: { execute?: Function }, systemIds: string[]): Promise<Set<string>> {
  const key = [...systemIds].sort().join(",")
  if (defaultCodeCache && defaultCodeCache.key === key && Date.now() - defaultCodeCache.at < 60_000) return defaultCodeCache.codes
  try {
    const rows = await (db as unknown as {
      select: (fields: Record<string, unknown>) => {
        from: (table: unknown) => { where: (cond: unknown) => Promise<Array<{ schemeCode: string }>> }
      }
    }).select({ schemeCode: constructionSchemes.schemeCode })
      .from(constructionSchemes)
      .where(and(
        eq(constructionSchemes.isDefault, true),
        systemIds.length ? inArray(constructionSchemes.systemId, systemIds) : undefined
      ))
    const codes = new Set(rows.map(row => String(row.schemeCode ?? "").replace(/^(外墙|屋面)/, "").trim()).filter(Boolean))
    defaultCodeCache = { key, codes, at: Date.now() }
    return codes
  }
  catch { return new Set() }
}

function filterReferencePagesByConstructionCodes<T>(pages: T[], codes: Set<string>): T[] {
  if (!codes.size) return pages
  return pages.map(page => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const raw = page as any
    const model = raw?.renderModel as { constructions?: Array<Record<string, unknown>>, systems?: Array<Record<string, unknown>> } | null | undefined
    if (!model) return page
    const key = Array.isArray(model.constructions) ? "constructions" : Array.isArray(model.systems) ? "systems" : null
    if (!key) return page
    const list = model[key] as Array<Record<string, unknown>>
    const kept = list.filter(item => codes.has(String(item.constructionCode ?? "").replace(/^(外墙|屋面)/, "").trim()))
    if (!kept.length || kept.length === list.length) return page
    return { ...raw, renderModel: { ...model, [key]: kept } } as T
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}

export function pointedSchemeCodeFromMessage(message: string): string | null {
  /**
   * 客户说「A3」时指的是图集里屋面的平屋面（正置）构造，对应方案编号 屋面Ⅰ-P1。
   * 注意数据里还有「外墙A3-2 / A3-3」，必须按部位区分，不能一律映射。
   */
  if (/\bA3\b|A3(?![\-\d])/i.test(String(message ?? "")) && /屋面|屋顶/.test(String(message ?? ""))) return "屋面Ⅰ-P1";
  const match = String(message ?? "").match(/(?:外墙|屋面)?\s*([A-Ha-h]\d{1,2}-\d{1,2})/)
  if (!match) return null
  const code = String(match[1]).toUpperCase()
  return message.includes("屋面") ? `屋面${code}` : `外墙${code}`
}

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
  const direct = /(生成|出|做|整理成|弄|来|给|写|生产)(一?份|个)?(正式|方案|推荐|节能计算)?报告|报告吧|报告发我|出个报告/.test(text);
  if (direct) return true;
  /**
   * 客户常用其他说法，实测（13516735065 民用外墙项目方案）连说五次都没出报告：
   * 「生产设计推荐报告」「报告把材料也加进去」「材料对比加入报告里面」「生产报告」「出方案」。
   * 这些都不能只认动词，名词组合与「往报告里加东西」同样是要报告。
   */
  if (/^.{0,8}(方案|推荐|生产|节能计算|选型|选型推荐)\s*报告$/.test(text)) return true;
  if (/报告.{0,6}(加|放|写|补|带上)|(加|放|写|补|带上).{0,8}报告/.test(text)) return true;
  if (/^(生产|出|做|来|给)(一?个|一?份)?(方案|推荐)(吧|呗)?$/.test(text)) return true;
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
/**
 * 把已经算好的整段话术「流式」发出去。
 *
 * 选型追问、推荐结论这些都是模板拼出来的，原来一次 writeSse 把整段丢给前端，
 * 消息刷地一下整块出现，看着比模型逐字输出生硬得多。
 * 这里切成十几到几十帧、每帧隔十几毫秒发出去，前端本来就按 delta 追加，不用改。
 */
async function writeStreamedDelta(reply: Parameters<typeof writeSse>[0], text: string): Promise<void> {
  const content = String(text ?? "");
  if (!content) return;
  // 短句不用拆，拆了反而一顿一顿
  if (content.length <= 28) {
    writeSse(reply, "delta", { text: content });
    return;
  }
  const frames = Math.min(48, Math.max(8, Math.ceil(content.length / 6)));
  const size = Math.ceil(content.length / frames);
  for (let offset = 0; offset < content.length; offset += size) {
    writeSse(reply, "delta", { text: content.slice(offset, offset + size) });
    await new Promise(resolve => setTimeout(resolve, 18));
  }
}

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

/**
 * 客户只给了 K 值时的参考厚度：用最常见的构造算一遍。
 * 选 I型薄抹灰 + 外墙A1-1 + 当量口径，因为这是图集里默认组合，
 * 客户拿去和当地要求比对时不会离谱。查不到就返回 null（宁可不说，也不编）。
 */
async function buildReferenceThicknessHint(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  targetK: number,
  message = ""
): Promise<string | null> {
  /**
   * 客户说「外模板」就该按外模板算，不能一律拿薄抹灰套。
   * 这里按关键词挑体系，认不出来才退回薄抹灰（最常见的那个）。
   */
  const FAMILY_KEYWORD: Array<[RegExp, string, string]> = [
    [/超低能耗/, "I型超低能耗建筑用VICP薄抹灰外保温系统", "超低能耗薄抹灰"],
    [/外模板/, "I型VICP复合外模板保温系统", "I型复合外模板"],
    [/装饰板/, "I型VICP复合保温装饰板保温系统", "I型复合保温装饰板"],
    [/加气混凝土/, "I型VICP复合加气混凝土板墙体系统", "I型复合加气混凝土板"],
    [/夹芯板|夹心板/, "VICP金属面夹芯板系统", "金属面夹芯板"],
    [/屋面/, "Ⅰ型VICP屋面保温系统", "I型屋面"],
    [/薄抹灰/, "I型VICP薄抹灰外保温系统", "I型薄抹灰"]
  ];
  const picked = FAMILY_KEYWORD.find(([pattern]) => pattern.test(message));
  const systemName = picked?.[1] ?? "I型VICP薄抹灰外保温系统";
  const label = picked?.[2] ?? "I型薄抹灰";
  try {
    const rows: Array<{ thickness: unknown, kValue: unknown, schemeCode: string }> = await db.select({
        thickness: thermalReferenceRows.thicknessMm,
        kValue: thermalReferenceRows.kValue,
        schemeCode: constructionSchemes.schemeCode
      })
      .from(thermalReferenceRows)
      .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
      .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
      .where(and(
        eq(insulationSystems.name, systemName),
        eq(constructionSchemes.isDefault, true),
        eq(thermalReferenceRows.calculationMode, "EQUIVALENT"),
        lte(thermalReferenceRows.kValue, targetK)
      ))
      .orderBy(asc(thermalReferenceRows.thicknessMm))
      .limit(1);
    const hit = rows[0];
    if (!hit) return null;
    const thickness = Number(hit.thickness);
    const kValue = Number(hit.kValue);
    /**
     * 横向对比必须走客户《VICP板与传统保温材料对比表》，不能凭经验写死。
     * 原先这里的「XPS 105 / EPS 145 / 岩棉 160」是手写的，和对比表的 5.2× / 7× 对不上，
     * 而且 EPS 压根不在客户的五种材料里——客户拿文档一对就发现数字是假的。
     */
    const compareLines = TRADITIONAL_MATERIALS.map(material => {
      const ratio = material.ratioH05;
      const mm = Math.ceil(thickness * ratio.max);
      const ratioText = Math.abs(ratio.min - ratio.max) < 0.01
        ? `${ratio.max}×`
        : `${ratio.min}∽${ratio.max}×`;
      return `- ${material.name}　${mm}mm（${ratioText}VICP）`;
    });
    const woolRatio = TRADITIONAL_MATERIALS.find(item => /岩棉/.test(item.name))?.ratioH05.max;
    return [
      `先给个参考（当量口径）：按 **${/屋面/.test(message) ? "120mm 钢筋混凝土楼板" : "200mm 钢筋混凝土"} + ${label}（${hit.schemeCode}）** 算，`,
      `K≤${targetK} 大概需要 **${thickness}mm**（K=${kValue.toFixed(3)}）。`,
      `—— 通用构造参考值，分层口径会更薄。`,
      "",
      `**同样 K≤${targetK}，各家要多厚**（按客户对比表的厚度比值换算）`,
      "",
      `- **VICP 板**　${thickness}mm ← 基线`,
      ...compareLines,
      "",
      woolRatio
        ? `**VICP 的优势**：同样保温效果，厚度约为岩棉的 1/${woolRatio}，外墙面层荷载小、不占室内空间；芯材为无机材料，A 级不燃。`
        : "**VICP 的优势**：同样保温效果所需厚度远小于传统材料，外墙面层荷载小、不占室内空间；芯材为无机材料，A 级不燃。",
      "",
      "（倍数取自对比表「同一节能标准下所用材料厚度比值」，未计构造层；正式方案以表格数值为准。）"
    ].join("\n");
  }
  catch {
    return null;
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
  const { app, request, reply, user, conversation, content: rawContent, attachmentFileIds, optionId, optionIds, selectedIds, selectedProductIds, action, confirmAction, selectionKind, knowledgeChunks: providedChunks, mapSources } = options;
  const content = rawContent ?? "";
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
  /**
   * 身份/能力类问题（你是谁、介绍下自己、你能干什么）同样不进选型。
   * 会话里只要挂着一个没做完的选型任务，选型吸收会把任何一句话都当成在补条件，
   * 最后用「还缺城市」盖掉自我介绍——客户问「你是谁」，收到的却是「要更好地为你推荐…」。
   */
  const identityQuestion = isIdentityOrCapabilityQuestion(content);
  const skipSelectionTurn = complianceQuestion || identityQuestion;
  // 选型增量是辅助能力：抽不到、读不到任务都不应打断本轮回答
  const selectionTurn = solutionEnabled && !skipSelectionTurn
    ? await applySelectionDeltaTurn(solutionContext, content, domainDecision?.semantic?.selectionDelta ?? null)
      .catch((error: unknown) => {
        // 吞掉但必须留痕：选型链路的异常不能静默，否则排查时只剩"没有进入选型"
        solutionContext.app.log?.warn?.({ err: error }, "选型增量处理失败，本轮按普通对话继续");
        return null;
      })
    : null;
  // 合规提问以前只拦了增量、没拦吸收，仍会被追问「要做哪套系统」；这里一并跳过
  console.log("[ABS_CALL] enabled=%s skip=%s msg=%s", solutionEnabled, skipSelectionTurn, String(content).slice(0, 30));
  const absorbed: AbsorbSelectionResult | null = solutionEnabled && !skipSelectionTurn
    ? await absorbCustomerSelection(solutionContext, content)
      .catch((error: unknown) => {
        app.log?.warn?.({ content, err: error }, "选型吸收失败，本轮按普通对话继续");
        return selectionTurn?.blockedFormal
          ? { hold: selectionTurn.followUp || null, recommendNow: false, dto: selectionTurn.dto }
          : null;
      })
    : null;
  /**
   * 后置守卫：客户这轮**一个字都没提系统**时，任务里不该留着体系。
   *
   * 前面在选型入口已经清过一次，但一句话给全条件的路径（「芜湖 民用 外墙 k0.5 当量」）
   * 仍会带着 I/Ⅱ 型薄抹灰出结果——说明还有别的写入点（模型增量 / 补默认）在入口之后生效。
   * 客户要求「系统是必须要选的」，所以在这里兜最后一次：清掉并把进度打回「请选系统」，
   * 前端据此出选择卡片。
   */
  const absorbedDto = absorbed?.dto ?? null;
  if (absorbed && absorbedDto && absorbedDto.parts.length > 0) {
    const mentionsSystem = /VICP|薄抹灰|外模板|装饰板|加气|夹芯|夹心|屋面/i.test(content);
    const wantsDefaultPick = /看着推荐|你推荐|你定|随便|都行|听你的|你看着办/.test(content);
    const hasAutoScope = absorbedDto.parts.some(part => (part.systemScope?.length ?? 0) > 0);
    // 客户本轮只是答 K 或口径、但前面已经选过系统时不能清，否则会退回「请选系统」死循环
    const chosenBefore = hasAutoScope && !mentionsSystem
      ? await customerPreviouslyNamedSystem(solutionContext, content)
      : false;
    if (!mentionsSystem && !chosenBefore && !wantsDefaultPick && hasAutoScope) {
      try {
        const clearedDto = await applySelectionTaskPatch(solutionContext, {
          parts: absorbedDto.parts.map(part => ({
            applicationPart: part.applicationPart,
            systemScope: [] as string[],
            systemScopeNames: [] as string[]
          }))
        }, absorbedDto.revision);
        absorbed.dto = clearedDto;
        absorbed.hold = clearedDto.progress.nextAsk?.text ?? absorbed.hold;
        absorbed.recommendNow = false;
      } catch {
        // 清不掉就按原样继续，不能因为这步让整轮回答失败
      }
    }
  }
  /**
   * 推送用最新状态：absorbCustomerSelection 在本轮可能改写了任务（例如改城市），
   * 而 selectionTurn 的 dto 是它之前算的。用旧 dto 会让界面停在旧城市。
   */
  const selectionTaskForSse = absorbed?.dto ?? selectionTurn?.dto ?? null;
  /**
   * 本轮城市被改写时，必须告诉用户「之前的结果已失效」，不能静默换掉条件。
   * 但「第一次填城市」不算改：那时 selectionTurn 的 dto 还没有城市（null），
   * 一比较就成立，客户开门第一句「我有个芜湖的项目」就会听到
   * 「已按芜湖市更新项目城市，之前的推荐已作废」——他压根没做过推荐。
   * 必须有旧城市、且新旧不同，才算真的改了城市。
   */
  /**
   * 城市变更提示统一由 absorbCustomerSelection 给出（它同时看得到改前和改后）。
   * 这里不再拿两个 dto 相互比较——那个比较既会把「首次填城市」误判成改城市，
   * 又在客户真的改城市时（模型也解析出了新城市、两边相等）一声不响。
   */
  // 只有「原来有城市、这次改成了别的」才提示；首轮填城市不算改
  const regionChanged = Boolean(absorbed?.regionChanged);
  const withRegionNote = (text: string) => (regionChanged
    // 改城市会让原推荐失效：既要说明已改，也要说明旧结果不能再用
    ? `已按${selectionTaskForSse?.regionName ?? "新城市"}更新项目城市，之前的推荐已作废并重新核对。${text}`
    : text);
  /**
   * 客户在流程中间问完全不相关的事（联系方式、价格、天气…）时，不要再用流程话术回答。
   * 实测（13516735065）客户问「设计联系方式」，系统回「兰州市 · I型薄抹灰 · 9 个档位」。
   *
   * 判定刻意保守：必须①命中明确的偏题词 ②本轮没有推进任何选型条件，才判偏题。
   * 客户说「济南」「0.3」「按当量算」这类推进条件的话永远不会被判偏题。
   */
  const OFF_TOPIC_PATTERN = /联系方式|怎么联系|联系电话|电话是多少|邮箱|微信|你们是哪|你们厂|公司地址|多少钱|什么价|报价|多久到货|供货周期|天气|股票|PPT|帮我写|工资/;
  const flowAdvanced = Boolean(
    (absorbed as { applied?: boolean } | null)?.applied
    || selectionTurn?.applied
    || isExplicitReportRequest(content)
    || /换个系统|换一套|改成|改为|调整成|对比|比较|比一下|出报告|生成报告/.test(content)
  );
  /**
   * 偏题判定：命中偏题词就按偏题处理，不再要求「本轮没推进条件」。
   * 因为客户说「岩棉板多少钱一平」时，系统会把「岩棉」当成选型条件吸收掉（flowAdvanced=true），
   * 于是偏题判定失效、又绕回选型话术。这里让偏题词优先。
   */
  const offTopicTurn = OFF_TOPIC_PATTERN.test(content);
  /**
   * 「还在学习」话术：先说现在能做什么，再说这件事还没学到，不给客户绕圈子。
   */
  const OFF_TOPIC_ANSWER = "目前我能做的是保温选型和热工计算：按城市、部位和目标 K 值推荐体系，也能算分层/当量参数、出方案报告。"
    + "您提到的这个我还在学习，暂时答不上来。如果想继续刚才那套方案，说一声就行。";
  // 先把本轮收到的条件确认一句，再问下一项；否则客户说了 K 却只听到「你要做什么系统」
  /**
   * 自定义构造热工计算：不依赖选型任务状态，直接在生成层判一次。
   * 实测推荐完成后再问「芯材 λ=0.0025…当量导热系数」，absorb 那条分支拿不到任务就跳过了。
   */
  const customCalcHold = (() => {
    const layers = parseCustomLayers(content);
    if (!layers.some(layer => layer.lambda != null)) return null;
    const result = calculateCustomConstruction({ layers });
    return result.missing.length
      ? ["按热工计算表格口径（R=h/(λ·a)、R0=0.11+ΣR+0.04、K=1/R0）已经能算。", missingHint(result.missing), "",
        "已识别：" + layers.map(layer => `${layer.name} λ=${layer.lambda ?? "—"} 修正=${layer.correction ?? "—"}${layer.thicknessMm != null ? ` 厚=${layer.thicknessMm}mm` : ""}`).join("；")].join("\n")
      : formatCustomResult(result);
  })();
  /**
   * 客户先说 K 值、还没说城市时，不要只反问一句。
   * 用最常用的构造（I型薄抹灰 外墙A1-1、200mm 钢筋混凝土）先算个参考厚度摆在前面，
   * 追问就从「问了白问」变成「补充信息让结果更准」。
   * 只挂在「问城市/建筑类型」这一种追问上，其他追问不动。
   */
  const thicknessHint = (() => {
    const holdText = String(absorbed?.hold ?? "");
    if (!/城市|建筑类型/.test(holdText)) return null;
    /**
     * 只在 parts 里找不够：客户「只说了 K，没说城市」时 step1 就阻塞，
     * parts 可能还没建出来，targetK 是空的。要退回到从原句里解析 K。
     */
    const parts = (absorbed?.dto as { progress?: { parts?: Array<{ targetK?: number | null }> } } | undefined)?.progress?.parts ?? [];
    const fromParts = parts.map(part => part.targetK).find((value): value is number => typeof value === "number" && value > 0);
    const fromText = (() => {
      /**
       * 客户两种写法都有：「K 0.3」和「0.3 的 k 值」。
       * 只匹配前一种会漏掉后一种，而后者在真实对话里非常常见。
       */
      const text = String(content);
      const forward = text.match(/(?:K|k|传热系数)[^0-9]{0,6}(\d?\.\d{1,3})/);
      const backward = text.match(/(\d?\.\d{1,3})\s*(?:的)?\s*(?:K|k)\s*值/);
      const value = forward?.[1] ?? backward?.[1];
      return value == null ? null : Number(value);
    })();
    const targetK = fromParts ?? (fromText != null && fromText > 0 ? fromText : null);
    return targetK == null ? null : buildReferenceThicknessHint(app.db, targetK, String(content));
  })();
  const thicknessHintText = thicknessHint ? await thicknessHint.catch(() => null) : null;
  /**
   * 客户对「想让我按厚度优先重选一套吗」的确认（「可以」「好的」）。
   * 这句以前被澄清层当成「想听建议」拦下，回一句「想看哪类做法」，
   * 客户明明答应了却什么都没发生。这里直接捞能满足厚度的体系给他。
   */
  const thicknessFirstAnswer = (async (): Promise<string | null> => {
    const trimmedContent = String(content ?? "").trim();
    const isAck = /^(?:可以|好的|行|是的|好|要|没问题|OK|ok)[。！!]?$/.test(trimmedContent);
    const isExplicitThicknessFirst = /厚度优先|按厚度(?:来|选|重选)|重选一套/.test(trimmedContent);
    if (!isAck && !isExplicitThicknessFirst) return null;
    try {
      const recent = await app.db.select({ content: aiMessages.content }).from(aiMessages)
        .where(and(eq(aiMessages.conversationId, conversation.id), eq(aiMessages.role, "ASSISTANT")))
        .orderBy(desc(aiMessages.createdAt)).limit(4);
      const lastAi = recent.find(item => (item.content ?? "").trim().length > 0)?.content ?? "";
      if (!isExplicitThicknessFirst && !/厚度优先/.test(lastAi)) return null;

      const task = await loadActiveTask(app.db, user.id, conversation.id);
      const part = task?.parts?.find(item => item.targetK != null && item.minThicknessMm != null);
      if (!part || part.targetK == null || part.minThicknessMm == null) return null;

      const preferSystemKeyword = (["薄抹灰", "外模板", "装饰板", "加气", "预制"].find(k => trimmedContent.includes(k))) ?? null;
      const options = await pickThicknessFirstOptions(app, {
        targetK: Number(part.targetK),
        minThicknessMm: Number(part.minThicknessMm),
        minExclusive: Boolean(part.minThicknessExclusive),
        calculationMode: part.calculationMode,
        preferSystemKeyword
      });
      const bound = `${part.minThicknessExclusive ? ">" : "≥"}${part.minThicknessMm}mm`;
      /**
       * 必须同时下发候选表：只回文字的话，H5 端只看到一段列表，
       * 客户没法点选、也看不到并列的厚度/K，等于把表格这一层能力丢了。
       * 厚度用保温板成品厚度，和上面文字里的数字保持一致。
       */
      if (options.length) {
        writeSse(reply, "reference_candidates", {
          queryRevision: 1,
          matchesCurrentQuery: true,
          candidates: options.slice(0, 5).map((item, index) => ({
            candidateId: `thickness-first-${item.schemeCode}`,
            position: index + 1,
            sourceType: "REFERENCE",
            referenceKind: "THERMAL_ROW",
            constructionCode: item.schemeCode,
            systemName: item.systemName,
            thicknessMm: item.plateThicknessMm,
            kValue: item.kValue,
            confirmationEligible: false
          }))
        });
      }
      /**
       * 按参考表样式展示：客户要的是图集那种「编号 / 厚度 / 热阻 / 传热阻 / 传热系数」表格，
       * 而不是一段文字列表（实测 2026-12-01 客户指定「用附件那种表格」）。
       * 命中体系的构造编号在正文里，按它反查知识页，交给前端渲染成参考表。
       */
      if (options.length) {
        try {
          const codes = [...new Set(options.map(item => item.schemeCode))].slice(0, 6);
          const pageIds: string[] = [];
          for (const code of codes) {
            const hits = await app.db.select({ id: knowledgePages.id }).from(knowledgePages)
              .where(and(eq(knowledgePages.parseStatus, "PARSED"), like(knowledgePages.parsedText, `%${code}%`))).limit(2);
            for (const hit of hits) if (!pageIds.includes(hit.id)) pageIds.push(hit.id);
          }
          if (pageIds.length) {
            const rows = await readConsumableReferencePages(app, pageIds, conversation.projectId, { allowNonCurrent: true });
            /**
             * `toReferencePageBlock` 的 matches 恒为空，表格不会高亮。
             * 这里按「构造编号 + 芯材厚度」对齐到页内 optionId，前端才会把命中的那行标出来。
             */
            /** 全局去重：同一构造同一档位可能在当量表、分层表都出现，只保留第一次命中的那页 */
            const seenOption = new Set<string>();
            const blocks = await Promise.all(rows.map(async row => {
              const block = await toReferencePageBlock(app, row);
              const constructions = block.renderModel?.constructions ?? [];
              /**
               * 表格和文字必须取同一批：文字只列 `options.slice(0, 5)`，
               * 表格若用全部 options 会高亮出文字里没有的档位
               * （实测文字 5 套、表格 7 条：多出 CB型E1-1 和 Ⅲ型A1-4 80mm）。
               */
              const matches = options.slice(0, 5).flatMap(item => {
                /**
                 * 构造编号会跨体系复用：外墙A1-4 同时属于 I/Ⅱ/Ⅲ 型复合保温板外贴体系，
                 * 同编号同厚度在不同体系下 K 也不同。只比编号 + 厚度 + K 仍可能串到隔壁体系，
                 * 所以再对齐一次体系名（renderModel 的 construction 带 systemName）。
                 */
                /**
                 * 只比构造编号（去掉「外墙」前缀）。体系名不做严格相等——
                 * renderModel 里的 systemName 和图集体系全名写法不一致（简称 vs 全名），
                 * 严格比会把绝大部分都挡掉（实测只剩 1 条高亮）。
                 * 跨体系的同编号档位靠下面的 K 值对齐即可区分。
                 */
                const construction = constructions.find(candidate =>
                  String(candidate.constructionCode ?? "").replace(/^外墙/, "") === item.schemeCode.replace(/^外墙/, ""));
                if (!construction) return [];
                /**
                 * 必须同时对齐 K 值：同一构造同一厚度在图集里可能有多个 K
                 * （基层墙体不同，例如 A1-1 的 70mm 有 0.258 和 0.404 两行）。
                 * 只比厚度会把同厚度的其它基层也高亮出来——实测文字推 4 套、表格高亮 9 条。
                 */
                const option = construction.options.find(o =>
                  Number(o.thicknessMm) === Number(item.coreThicknessMm)
                  && (item.kValue == null || Math.abs(Number(o.kValue) - Number(item.kValue)) < 5e-4));
                if (!option) return [];
                return [{ pageId: block.page.pageId, constructionId: construction.constructionId, optionId: option.optionId, fieldKeys: ["kValue", "totalThermalResistance"] }];
              });
              /**
               * 同一构造同一档位可能出现在多页（当量表 + 分层表），
               * 客户看到的是「文字推 4 套、表格高亮 7 条」，对不上。
               * 按 constructionId + optionId 去重，一档只留一条。
               */
              /**
               * 去重键不能用 constructionId/optionId：同一构造编号（外墙A1-4）在不同体系下
               * 会生成不同的 constructionId，按 id 去重等于没去重（实测仍出 7 条）。
               * 用「构造编号 + 厚度 + K」才能真正确认「是不是同一档」。
               */
              const unique = matches.filter(match => {
                const cons = constructions.find(c => c.constructionId === match.constructionId);
                const opt = cons?.options?.find(o => o.optionId === match.optionId);
                const key = `${String(cons?.constructionCode ?? "").replace(/^外墙/, "")}:${opt?.thicknessMm ?? ""}:${Number(opt?.kValue ?? 0).toFixed(4)}`;
                if (seenOption.has(key)) return false;
                seenOption.add(key);
                return true;
              });
              return unique.length ? { ...block, matches: unique } : block;
            }));
            if (blocks.length) writeSse(reply, "reference_pages", { referencePages: blocks });
          }
        } catch {
          // 表格取不到不影响文字结论
        }
      }
      if (!options.length) {
        return `按厚度优先也找不到能做到 ${bound} 的档位：在 K≤${Number(part.targetK).toFixed(2)} 的前提下，现有已发布体系都达不到这个厚度。`
          + "这种情况只能换更大的板型或走非标规格，我可以把各体系的最厚档列给你核对。";
      }
      return [
        `好，那就按厚度优先来——保留 K≤${Number(part.targetK).toFixed(2)} 和厚度 ${bound}，把体系范围放开后，能满足的是这几套：`,
        "",
        ...options.slice(0, 5).map(item =>
          `- **${item.systemName}**（${item.schemeCode}）：保温板 **${item.plateThicknessMm}mm**${item.fixedLayerMm > 0 ? `（芯材 ${item.coreThicknessMm} + 固定层 ${item.fixedLayerMm}）` : ""}，K=${item.kValue.toFixed(3)}`),
        "",
        `其中最薄的是 ${Math.min(...options.slice(0, 5).map(item => item.plateThicknessMm))}mm。要按哪一套出方案报告，直接说构造编号就行。`
      ].join("\n");
    } catch {
      return null;
    }
  })();

  const selectionHold = offTopicTurn
    ? null
    : (customCalcHold ?? (absorbed?.hold ? `${absorbed.acknowledged ?? ""}${thicknessHintText ? `${thicknessHintText}\n\n` : ""}${absorbed.hold}` : null));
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
  /**
   * 传统材料对比不要走结构化查询。
   * 「和岩棉板比一下」以前被判成 MATERIAL_COMPARE + requiresCandidateQuery，
   * 于是走结构化查询，最后回一句「岩棉板那一侧还缺少可比数据」——
   * 其实我们自己的对比表（岩棉/热固/GEPS/XPS/聚氨酯）就能算，不该绕开。
   */
  const wantsTraditionalCompare = /对比|比较|比一下|比一比|哪个厚|谁更厚/.test(content)
    && /岩棉|热固|石墨|GEPS|XPS|EPS|挤塑|聚苯|聚氨酯|传统材料|传统保温|保温材料/.test(content);
  const structuredRequest = !selectionHold && !recommendNow && domainDecision && !domainDecision.semantic?.pageQuery
    && !wantsTraditionalCompare
    && (domainDecision.mutation === "QUERY" || domainDecision.requiresCandidateQuery)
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
  /**
   * 模型常把「…系统，K 0.30，当量计算」误判成要执行热工计算，于是选型明明已经跑出候选，
   * 最后却回一句「还差几个条件，补齐我就能算」——客户看到 12 条档位却被告知条件不足。
   * 判据：计算请求没给出具体构造和厚度（本来就没法执行），而选型已有结果 → 按选型回答。
   */
  const calcRequestActionable = Boolean(domainDecision?.semantic?.calculationRequest?.schemeId)
    || domainDecision?.semantic?.calculationRequest?.thicknessMm != null;
  const agentEnabled = Boolean(!selectionCollecting && agentModel && allowedTools.length > 0 && !directCalculation && !domainDecision?.semantic?.calculationRead && !parameterRead && !domainDecision?.semantic?.factRead && domainDecision?.mutation !== "QUERY" && !directDomainRead && !directSolutionReport && !directReferenceReport && !directProductRead && !pureExplanation && !offTopicTurn);

  // Agent 路径由工具按需检索；无工具模型或知识问答注入仍走预检索，避免假装已有 Agent 能力。
  const needKnowledgeLookup = !selectionCollecting && (offTopicTurn || adviceQuery || !complianceExplanation && !parameterRead && !domainDecision?.semantic?.calculationRead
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
  /**
   * 「把 D4-1 的岩棉改到 55mm，K 是多少」——图集没有这一档时按层数据重算。
   * 只在选型查不到候选时才生效，查得到就用图集现成的值。
   */
  /**
   * 严格识别（带构造编号）优先；客户刚选完系统时常见「保温厚度改成 90mm」这种说法，
   * 没有编号也要能用——落到当前选中系统下的构造上重算。
   */
  const recalcIntent = parseThicknessRecalcIntent(content) ?? await (async () => {
    const loose = parseThicknessRecalcLoose(content);
    if (!loose) return null;
    const task = await loadActiveTask(app.db, user.id, conversation.id).catch(() => null);
    const scope = task?.parts?.flatMap(part => part.systemScope ?? []) ?? [];
    if (!scope.length) return null;
    try {
      const [scheme] = await app.db.select({ code: constructionSchemes.schemeCode }).from(constructionSchemes)
        .where(inArray(constructionSchemes.systemId, scope)).limit(1);
      if (!scheme) return null;
      return { code: scheme.code, newThicknessMm: loose.newThicknessMm, layerHint: null, asPlateTotal: true };
    } catch {
      return null;
    }
  })();
  /**
   * 客户要对比的那一轮（「和岩棉板比一下」）不是推荐轮，以前整块逻辑被 `if (recommendNow)` 挡在外面，
   * 于是永远走不到对比表，只能由模型泛泛回一句「资料里没有岩棉板的参考档位」。
   * 这里让对比轮也进来：用任务里已确认的 K 和档位算出对比，不重复推送候选表。
   */
  const bareCompareTurn = /^(对比|比较|对比一下|比较一下|比一下|比一比|材料对比|做个对比|做材料对比|加入材料对比)\s*[。！!]?$/.test(content.trim());
  const wantsCompareTurn = bareCompareTurn
    || (/对比|比较|比一下|比一比|哪个厚|谁更厚/.test(content)
      && /岩棉|热固|石墨|GEPS|XPS|EPS|挤塑|聚苯|聚氨酯|传统材料|传统保温|保温材料/.test(content));
  if (recommendNow || wantsCompareTurn) {
    const active = await loadActiveTask(app.db, user.id, conversation.id).catch(() => null);
    const part = active?.parts.find(item => item.targetK != null) ?? active?.parts[0];
    /**
     * 本轮消息里直接带的 K 也要能用：客户一句话给齐条件（「…传热系数 0.3，当量算，给我推荐」）时，
     * 任务里 K 偶尔没落库（模型抽取波动），以前这一轮就白跑了、还反问 K。
     * 这里把消息里的 K 作为兜底，不依赖状态机是否记住。
     */
    const messageTargetK = (() => {
      const explicit = parseExplicitTargetK(content)[0]?.targetK;
      if (explicit != null) return Number(explicit);
      const hit = /传热系数[^0-9]{0,6}(\d+(?:\.\d+)?)/.exec(content)
        ?? /[Kk]\s*值?[^0-9]{0,4}(\d+(?:\.\d+)?)/.exec(content);
      return hit ? Number(hit[1]) : null;
    })();
    const effectiveTargetK = part?.targetK != null ? Number(part.targetK) : messageTargetK;
    selectionRecommend = effectiveTargetK != null ? await querySolutionCandidates({ ...solutionContext, onEvent: onCandidateEvent }, {
      intent: "REFERENCE_LOOKUP",
      metric: "K",
      targetK: Number(effectiveTargetK),
      targetValue: Number(effectiveTargetK),
      mode: "MAX_LIMIT",
      systemIds: part?.systemScope?.length ? part.systemScope : undefined,
      // 客户点名某个构造（如「外墙A1-3 也看看」）时才放开默认构造限制
      /**
       * TODO(全部构造)：客户说「全部构造」时想放开默认构造限制，但用 "*" 放开的实测结果不对
       * （薄抹灰 2 套体系返回 63 个档位却全部判定不达标，与 A1-1 有 13 档达标矛盾），
       * 需要先核对放开后的筛选口径再上线，暂按原逻辑只认具体编号。
       */
      schemeCode: pointedSchemeCodeFromMessage(content) ?? undefined,
      /**
       * 客户说「平屋面（正置）」「坡屋面倒置」这类屋面形式时，按构造名里的中文匹配。
       * 图集里正置/倒置是两种构造（K 值不同），不能只靠「屋面」两个字。
       * 只说「平屋面」不带正倒时不传，让两种做法都进候选（客户 2026-11-20 选 A）。
       */
      schemeNameIncludes: (() => {
        const flat = /平屋面/.test(content), slope = /坡屋面/.test(content);
        const positive = /正置/.test(content), inverted = /倒置/.test(content);
        if (flat && positive) return "平屋面正置";
        if (flat && inverted) return "平屋面倒置";
        if (slope && positive) return "坡屋面正置";
        if (slope && inverted) return "坡屋面倒置";
        return undefined;
      })(),
    }) : null;
    if (wantsCompareTurn && (!selectionRecommend || !selectionRecommend.candidates.length)) {
      compareNarrative = "请先完成产品选型推荐（确认城市、建筑类型、保温体系与目标传热系数 K），拿到推荐方案后我再为你做材料对比。";
    }
    if (selectionRecommend) {
      if (!wantsCompareTurn) await publishCandidateResult({ ...solutionContext, taskState: taskDecision.state, onEvent: onCandidateEvent }, {
        query: selectionRecommend.queryState,
        candidates: selectionRecommend.candidates,
        createdAt: new Date().toISOString()
      });
      const selectedCandidateId = (activeSolution as { selectedCandidateIds?: string[] } | null)?.selectedCandidateIds?.[0];
      const candidateList = selectionRecommend.candidates;
      type Candidate = (typeof candidateList)[number];
      // 每个体系出一个代表档位，客户选了两套就出两张表
      const bars = groupCandidateBars(candidateList, selectedCandidateId);
      // 客户开口要对比才出表；推荐那一轮只做邀请，不硬塞对比结果
      const wantsCompare = wantsCompareTurn || /对比|比较|比一比|比一下|比比|哪个好|优势|差别|区别|差在哪|和.{1,8}比|跟.{1,8}比|比.{1,4}怎么样/.test(content);
      if (bars.length && effectiveTargetK != null && wantsCompare) {
        const allMaterials = await loadTraditionalMaterials(app.db).catch(() => []);
        const materials = filterTraditionalMaterialsByMessage(allMaterials, content);
        const built: Array<{ candidate: Candidate; comparison: MaterialComparisonPayload }> = [];
        for (const candidate of bars) {
          // 线上存在「产品层热阻 = 总热阻」的档位，相减为 0，此时回落到表面换热阻 + 基层墙体
          const fixed = await resolveFixedResistance(app.db, {
            totalResistance: candidate.totalThermalResistance ?? null,
            productResistance: candidate.productThermalResistance ?? null,
            substrateMaterial: candidate.substrateMaterial ?? null,
            substrateThicknessMm: candidate.substrateThickness ?? null
          }).catch(() => null);
          if (fixed == null) continue;
          const comparison = buildMaterialComparisonPayload({
            materials,
            targetK: Number(effectiveTargetK),
            fixedResistance: fixed.value,
            fixedResistanceBasis: fixed.basis,
            vicp: {
              name: candidate.systemName ?? "VICP",
              thicknessMm: candidate.thicknessMm ?? 0,
              kValue: candidate.kValue ?? 0,
              // 对比表口径：VICP 导热系数 ≤0.005、A2 级不燃。
              // 之前都传 null，导致表里这两行永远是「—」，客户看不出对比基础。
              lambda: VICP_BASELINE.thermalConductivity,
              correctionFactor: 1,
              combustionGrade: VICP_BASELINE.combustionGrade
            }
          });
          if (comparison) built.push({ candidate, comparison });
        }

        if (built.length) {
          const primary = built[0]!;
          const comparison: MaterialComparisonPayload = built.length > 1
            ? {
                ...primary.comparison,
                /** 每套体系各带一份完整对比：材料厚度按各自基准热阻算，不能挤进同一列 */
                variants: built.map(item => ({
                  vicp: item.comparison.vicp!,
                  fixedResistance: item.comparison.fixedResistance,
                  fixedResistanceBasis: item.comparison.fixedResistanceBasis ?? null,
                  materials: item.comparison.materials,
                  notes: item.comparison.notes
                }))
              }
            : primary.comparison;
          storedComparison = comparison;
          writeSse(reply, "material_comparison", comparison);
          // 用真实算出的厚度说话：客户最关心「同样达标，我要多厚、防火够不够」
          const atTarget = (source: MaterialComparisonPayload, keyword: string) => source.materials
            .find(item => item.name.includes(keyword))?.thicknessAtTargets
            .find(item => Math.abs(item.targetK - Number(part!.targetK)) < 1e-9)?.thicknessMm ?? null;
          const pairs = [
            ["岩棉板", atTarget(primary.comparison, "岩棉")],
            ["热固复合聚苯板", atTarget(primary.comparison, "热固")],
            ["石墨板 GEPS", atTarget(primary.comparison, "石墨")],
            ["XPS", atTarget(primary.comparison, "挤塑")],
            ["聚氨酯", atTarget(primary.comparison, "聚氨酯")]
          ].filter(([, mm]) => typeof mm === "number" && mm! > 0) as Array<[string, number]>;
          const vicpMm = Number(primary.candidate.thicknessMm ?? 0);
          /**
           * 取对比表里倍数最小的那种（聚氨酯 4.2 倍），说法统一到客户手里的表。
           * 新格式是「7×H05」「(8.8∽10.6)×H05」，不能再按「~」切最后一段取整数——
           * 那样会 parse 出 NaN，排序失效、结论句还会冒出半截「×H05」。
           */
          const ratioValue = (text: string | null | undefined) => {
            const value = String(text ?? "");
            const range = value.match(/\(\s*([\d.]+)\s*[∽~\-]\s*([\d.]+)\s*\)/);
            if (range) return Number(range[1]);
            const single = value.match(/([\d.]+)\s*×/);
            return single ? Number(single[1]) : Number.POSITIVE_INFINITY;
          };
          const thinnestRatioMaterial = (primary.comparison.materials ?? [])
            .filter(item => item.thicknessRatioVsVicp)
            .sort((left, right) => ratioValue(left.thicknessRatioVsVicp) - ratioValue(right.thicknessRatioVsVicp))[0];
          const ratioText = thinnestRatioMaterial?.thicknessRatioVsVicp ?? "";
          /**
           * 这一段以前是一整块流水句：客户要逐句读才知道「差多少、为什么差、要不要往下走」。
           * 正文是按 markdown 渲染的，所以这里改成「结论 → 明细 → 差异 → 下一步」的短段结构，
           * 关键数字加粗；表里已有的逐项厚度在这里只作核对清单，不再揉进段落。
           */
          const kText = Number(effectiveTargetK ?? part?.targetK ?? 0).toFixed(2);
          const thinnestPair = pairs.length
            ? pairs.reduce((best, item) => (item[1] < best[1] ? item : best))
            : null;
          const blocks: string[] = [];
          /**
           * 多套体系时结论必须一次说全。
           * 以前只念第一套的名字（「I型…只需 15mm」），客户看着下面两张表，
           * 会以为另一套没算出来，或者被误导成只有第一套达标。
           */
          const vicpNeeds = built.map(item => ({
            name: item.comparison.vicp?.name ?? "VICP",
            mm: Number(item.candidate.thicknessMm ?? 0)
          }));
          const vicpText = vicpNeeds.length > 1
            ? vicpNeeds.map(item => `${item.name} 只需 **${item.mm}mm**`).join("、")
            : `VICP 只需 **${vicpMm}mm**`;
          // 结论用引用块：左侧有一条竖线和浅底，客户扫一眼就能停在这里
          blocks.push(thinnestPair
            // ratioText 本身已带「倍」（如「4~3 倍」），这里不再补，否则会出现「4~3 倍 倍」
            ? `> **结论**：K≤${kText} 时，${vicpText}；最省的传统材料（${thinnestPair[0]}）也要 **${thinnestPair[1]}mm**${ratioText ? `，相当于 VICP 的 **${ratioText.replace(/^[\(（]/, "(").replace(/[\)）]$/, ")")}**` : ""}。`
            : `> **结论**：K≤${kText} 时，${vicpText}。`);
          if (pairs.length) {
            blocks.push(["**同目标厚度**（按对比表的厚度倍数换算，向上取整到 1mm）", ...pairs.map(([name, mm]) => `- ${name} **${mm}mm**`)].join("\n"));
          }
          blocks.push([
            "**差在哪**",
            "- 导热系数：VICP ≤**0.005**（H05 档）/ ≤**0.008**（H08 档）；传统材料 **0.024~0.060**。λ 差一倍，厚度就差一倍",
            "- 防火：VICP **A2 级不燃**；GEPS、XPS、聚氨酯为 B1；岩棉与 G 型同为 A2，但厚得多"
          ].join("\n"));
          blocks.push(built.length > 1
            ? `对${selectionTaskForSse?.regionName ?? "你这边"}的${selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "住宅" : "公建"}外墙来说，这几套都满足 K≤${kText}，厚度与构造差异见上面的表。`
            : `对${selectionTaskForSse?.regionName ?? "你这边"}的${selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "住宅" : "公建"}外墙来说，这套厚度最省，也省掉锚固、找平这些配套工序。`);
          blocks.push("要现在出方案报告吗？说一声我就按这套条件生成。");
          compareNarrative = blocks.join("\n\n");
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
      await writeStreamedDelta(reply, fullText);
      return;
    }
    if (offTopicTurn) {
      /**
       * 偏题统一一句短的：「资料里查不到 xxx」。
       * 客户明确要求别写长，也别绕回选型。
       */
      const topic = content.replace(/[？?。！!，,]/g, "").trim().slice(0, 16);
      fullText = topic ? `资料里查不到「${topic}」相关的内容。` : "资料里查不到相关内容。";
      await writeStreamedDelta(reply, fullText);
      return;
    }
    if (selectionHold) {
      fullText = withRegionNote(selectionHold);
      await writeStreamedDelta(reply, fullText);
      return;
    }
    /**
     * 「大概 0.3 的标准」这种说法，模型会反问「您说的这个 0.3，是不是传热系数？」——
     * 客户已经把指标说清楚了，再反问就是没听懂。这里直接确认并推进到口径。
     */
    const standardKValue = /(\d+(?:\.\d+)?)\s*(?:的)?\s*(?:标准|规范|要求|限值|控制值)/.exec(content);
    if (standardKValue) {
      const value = Number(standardKValue[1]);
      if (Number.isFinite(value) && value > 0 && value <= 1) {
        fullText = `传热系数 K≤${value.toFixed(2)} 我记下了。接下来按当量算，还是分层算？`;
        await writeStreamedDelta(reply, fullText);
        return;
      }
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
    const switchModeReply = /(?:改成|改用|改按|换|用|按)\s*(?:分层|当量)|(?:分层|当量)(?:计算|算|出|吧)/.test(content);
    let askedReportLastTurn = false;
    if (confirmOnly || switchModeReply) {
      try {
        const recentAssistant = await app.db.select({ content: aiMessages.content }).from(aiMessages)
          .where(and(eq(aiMessages.conversationId, conversation.id), eq(aiMessages.role, "ASSISTANT")))
          .orderBy(desc(aiMessages.createdAt)).limit(3);
        const lastAi = recentAssistant[0]?.content ?? "";
        askedReportLastTurn = (confirmOnly && recentAssistant.some(item => /要现在出方案报告吗|要不要.*报告|出.*报告吗|并直接生成报告吗/.test(item.content ?? "")))
          || (switchModeReply && /要改按(?:分层计算|当量计算)并直接生成报告吗/.test(lastAi));
      }
      catch { askedReportLastTurn = false; }
    }
    if (explicitReport || ((confirmOnly || switchModeReply) && askedReportLastTurn)) {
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
        const diagnosis = await diagnoseSolutionReportBlock({
          app,
          conversationId: conversation.id,
          userId: user.id
        });
        fullText = diagnosis.message;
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
      /**
       * 客户提过厚度要求时，必须出现在条件摘要里。
       * 以前只在「厚度达不到」时才提，一旦有解就半个字不说——
       * 客户明明说了「保温层厚度要大于30mm」，回答里只有「最薄 50mm」，
       * 看起来像这条要求被忽略了（实测会话 cb5dbf2b）。
       */
      const partThickness = recPart as {
        minThicknessMm?: number | null; minThicknessExclusive?: boolean;
        maxThicknessMm?: number | null; maxThicknessExclusive?: boolean;
      } | undefined;
      const thicknessCond = partThickness && (partThickness.minThicknessMm != null || partThickness.maxThicknessMm != null)
        ? describeThicknessBound({
          minMm: partThickness.minThicknessMm ?? null,
          minExclusive: Boolean(partThickness.minThicknessExclusive),
          maxMm: partThickness.maxThicknessMm ?? null,
          maxExclusive: Boolean(partThickness.maxThicknessExclusive)
        })
        : null;
      const conditions = [selectionTaskForSse?.regionName, selectionTaskForSse?.buildingType === "RESIDENTIAL" ? "居住建筑" : "公共建筑", systemLabel, recK, thicknessCond, recMode]
        .filter(Boolean).join(" · ");
      /**
       * 核对结果按「条件 → 结果 → 下一步」分三段，关键数字加粗。
       * 表格是随 SSE 先推到消息上方的，所以这里写「上方表格」；
       * 最后一句改成二选一的问法，客户知道可以直接跳过去看对比。
       */
      /**
       * 客户选了几套、实际命中几套，必须说清楚：
       * 2 套里只有 1 套达标时，表格里只是同一编号的 5 个厚度档，
       * 看着像数据重复，客户不知道另一套去哪了。
       */
      // 按 systemId 兜底统计：只看名字时，个别候选没有 systemName 就会被少算一套
      const hitSystemKeys = [...new Set(recCandidates
        .map(item => String((item as { systemId?: string }).systemId ?? item.systemName ?? "").trim())
        .filter(Boolean))];
      /**
       * 没出档位的那几套要说清「为什么」。
       * 只说「只有 2 套有达标的档位」，客户会以为是系统漏了，或者以为那套产品不行；
       * 实际常见原因是知识库里的档位没标「当量/分层」口径，被这次筛选排除在外。
       */
      let partialScopeNote: string | null = null;
      if (scopeCount > 1 && hitSystemKeys.length > 0 && hitSystemKeys.length < scopeCount) {
        const scopeNames = (recPart as { systemScopeNames?: string[] } | undefined)?.systemScopeNames ?? [];
        const scopeIds = (recPart as { systemScope?: string[] } | undefined)?.systemScope ?? [];
        const missing = scopeNames
          .map((name, index) => ({ name, systemId: scopeIds[index] }))
          .filter(item => !hitSystemKeys.includes(item.systemId ?? item.name));
        const reasons: string[] = [];
        for (const item of missing) {
          if (!item.systemId) continue;
          try {
            const rows = await app.db.select({
              thickness: thermalReferenceRows.thicknessMm,
              k: thermalReferenceRows.kValue,
              mode: thermalReferenceRows.calculationMode
            }).from(thermalReferenceRows)
              .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
              .where(eq(constructionSchemes.systemId, item.systemId));
            if (!rows.length) {
              reasons.push(`${item.name}：知识库里还没有它的参考档位`);
            }
            else if (rows.every(row => row.mode == null)) {
              reasons.push(`${item.name}：有 ${rows.length} 个档位，但都没标「当量/分层」口径，这次按${recPart?.calculationMode === "LAYERED" ? "分层" : "当量"}筛没纳入——需要核对来源口径`);
            }
            else {
              const usable = rows
                .filter(row => row.mode == null || row.mode === recPart?.calculationMode)
                .sort((left, right) => Number(left.k) - Number(right.k))[0];
              // 当量口径同样要换成保温板成品厚度，否则「最薄 25mm 达不到 K」会和标准表的 40 打架
              const usablePlate = usable && recPart?.calculationMode === "EQUIVALENT"
                ? plateThicknessFor(item.name, Number(usable.thickness)).plateMm
                : Number(usable?.thickness ?? 0);
              reasons.push(usable && Number(usable.k) > Number(recPart?.targetK ?? 0)
                ? `${item.name}：最薄 ${usablePlate}mm 时 K=${Number(usable.k).toFixed(3)}，达不到 K≤${Number(recPart?.targetK ?? 0).toFixed(2)}`
                : `${item.name}：这次没有符合口径的档位`);
            }
          }
          catch { reasons.push(`${item.name}：这次没有查到可用档位`); }
        }
        partialScopeNote = `你选的 ${scopeCount} 套体系里，只有 ${hitSystemKeys.length} 套有达标的档位。`
          + (reasons.length ? `\n- ${reasons.join("\n- ")}` : "");
      }
      // 该作用域拿不到 effectiveTargetK，从候选查询条件里取目标 K
      const scopeTargetK = Number((selectionRecommend as { queryState?: { targetK?: number } }).queryState?.targetK ?? 0);
      const recommendLines = [
        `${changedNow ? "**按你刚改的条件重算了一遍**" : "**按你这几个条件筛下来**"}：${conditions}`,
        /**
         * 总数和展示条数经常对不上（一共 21 个，表格只放得下 12 条），
         * 客户会以为系统在虚报。这里把两个数都说清楚。
         */
        `合格档位 **${selectionRecommend.matchedCount}** 个`
          + (selectionRecommend.candidates?.length && selectionRecommend.candidates.length < selectionRecommend.matchedCount
            ? `（下面列出最薄的 **${selectionRecommend.candidates.length}** 个，其余可按构造编号查）`
            : "")
          + (thinnest?.thicknessMm != null
            ? (() => {
              /**
               * 无论当量还是分层，报的都是**保温板成品厚度**（芯材 + 包覆浆料等固定层）。
               *
               * 「分层计算」是计算方法（逐层累加热阻，浆料 λ 为「—」不参与），
               * 不改变「保温板有多厚」这个实物事实。客户 2026-11-30 明确反馈：
               * 薄抹灰分层时只说 10mm 是错的，保温板实际是 10 + 5 + 5 = 20mm。
               * 以前这里限定了 isEquivalentMode，分层就退回报芯材，导致对话说 10mm、报告说 20mm。
               */
              const sourceCoreMm = (thinnest as { sourceThicknessMm?: number | null }).sourceThicknessMm;
              const rawCoreMm = sourceCoreMm != null ? Number(sourceCoreMm) : Number(thinnest.thicknessMm);
              const shownThickness = sourceCoreMm != null
                ? Number(thinnest.thicknessMm)
                : (thinnest.systemName
                  ? displayThickness(thinnest.systemName, Number(thinnest.thicknessMm),
                    (recPart as { calculationMode?: string | null } | undefined)?.calculationMode ?? null)
                  : Number(thinnest.thicknessMm));
              const plate = thinnest.systemName
                ? plateThicknessFor(String(thinnest.systemName), rawCoreMm)
                : null;
              const composition = plate?.verified && plate.fixedMm > 0 && shownThickness !== rawCoreMm
                ? `，芯材 ${rawCoreMm} + 固定层 ${plate.fixedMm}`
                : "";
              return `，最薄 **${shownThickness}mm**${composition}（K=${Number(thinnest.kValue).toFixed(3)}${scopeCount > 1 && thinnest.systemName ? `，${thinnest.systemName}` : ""}）`;
            })()
            : ""),
        ...(partialScopeNote ? [partialScopeNote] : []),
        /**
         * 客户确认了离谱的 K（如 2.1）就照算，但必须把风险摆在结果里，
         * 否则客户可能拿「15mm 就达标」去做设计。不改客户的输入，只负责提醒。
         */
        ...(scopeTargetK > 1
          ? [`**注意**：你给的 K=${scopeTargetK.toFixed(2)} 远超常规外墙范围（0.2~0.6），下面是按这个值算的结果，仅供参考；如果本意是 ${(scopeTargetK / 10).toFixed(2)}，说一声我重新算。`]
          : []),
        /**
         * 以前写「或『全都』」，但「全都」实际只返回两套体系的默认构造，客户会以为在糊弄他。
         * 改成引导客户说具体编号——指定编号是按构造精确重算的，这条本来就通。
         */
        /**
         * 不写具体构造编号做示例：客户会以为 A1-2 也是推荐结果之一，
         * 之前还专门问过「怎么推荐了两个构造」。
         */
        `具体数值见**上方表格**。想换别的基层构造，直接说构造编号（就在表格里），我按那个重算。`,
        `要现在出方案报告吗？还是要先看和岩棉板、XPS 这些传统材料的对比？`
      ];
      fullText = selectionRecommend.matchedCount
        ? withRegionNote(recommendLines.join("\n\n"))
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
            /**
             * 先分清「K 做不到」和「厚度做不到」。
             *
             * 客户提厚度下限时（「保温层厚度要大于 80mm」），档位被筛空的原因
             * 往往是厚度不够，而不是 K 不够。以前一律输出「都达不到 K≤0.20」，
             * 客户看到这套体系明明有 6 个档位达标、却被告知 K 做不到，
             * 只会认为系统算错了，然后反复重说同一句要求。
             */
            const thicknessRequirement = (() => {
              const minMm = Number((recPart as { minThicknessMm?: number | null } | undefined)?.minThicknessMm ?? NaN);
              const maxMm = Number((recPart as { maxThicknessMm?: number | null } | undefined)?.maxThicknessMm ?? NaN);
              if (!Number.isFinite(minMm) && !Number.isFinite(maxMm)) return "";
              const minExclusive = Boolean((recPart as { minThicknessExclusive?: boolean } | undefined)?.minThicknessExclusive);
              const maxExclusive = Boolean((recPart as { maxThicknessExclusive?: boolean } | undefined)?.maxThicknessExclusive);
              return [
                Number.isFinite(minMm) ? `厚度 ${minExclusive ? ">" : "≥"} ${minMm}mm` : "",
                Number.isFinite(maxMm) ? `厚度 ${maxExclusive ? "<" : "≤"} ${maxMm}mm` : ""
              ].filter(Boolean).join("，");
            })();
            const kTarget = Number((recPart as { targetK?: number | null } | undefined)?.targetK ?? 0);
            const requiredMinMm = Number((recPart as { minThicknessMm?: number | null } | undefined)?.minThicknessMm ?? NaN);
            if (thicknessRequirement && kTarget > 0 && systemIds.length && currentMode) {
              try {
                const kQualified = await app.db.select({
                  thickness: thermalReferenceRows.thicknessMm,
                  systemName: insulationSystems.name
                })
                  .from(thermalReferenceRows)
                  .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
                  .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
                  .where(and(
                    inArray(constructionSchemes.systemId, systemIds),
                    eq(thermalReferenceRows.calculationMode, currentMode),
                    lte(thermalReferenceRows.kValue, kTarget)
                  ));
                const thicknesses = kQualified.map(row => Number(row.thickness)).filter(Number.isFinite);
                if (thicknesses.length) {
                  const thickest = Math.max(...thicknesses);
                  const thinnest = Math.min(...thicknesses);
                  /**
                   * 厚度直接报**档位厚度**（＝图集「分层厚度」那一列，就是保温芯材）。
                   *
                   * 图集Ⅱ型薄抹灰 A2-1 原文：分层厚度 15/18/20/…/50，λ=0.008、α=1.25，
                   * R = 15/0.008/1.25 = 1.5 —— 参与热阻计算的就是这 15mm，
                   * 所以这一列是芯材本身，不是"芯材+包覆浆料"的成品板厚。
                   *
                   * 以前这里加固定层报成品（Ⅱ型 50→80），客户要 >50mm 时会看到
                   * 「最厚 80mm 却达不到 >50mm」这种自相矛盾的话；
                   * 而筛选那边用的是档位厚度 50，两边口径对不上。
                   * 现在统一用档位厚度，和筛选、和图集都一致。
                   */
                  const plateMmList = kQualified.map(row => Number(row.thickness)).filter(Number.isFinite);
                  const plateMax = plateMmList.length ? Math.max(...plateMmList) : thickest;
                  const plateMin = plateMmList.length ? Math.min(...plateMmList) : thinnest;
                  const gap = Number.isFinite(requiredMinMm) && plateMax < requiredMinMm
                    ? Math.round((requiredMinMm - plateMax) * 10) / 10
                    : null;
                  /**
                   * 「最厚 80mm，你要 >80mm」这种情况差的不是距离，是严格性。
                   * 只写「差 0mm」或干脆不解释，客户会以为 80 已经够了。
                   */
                  const exactlyOnBound = Number.isFinite(requiredMinMm) && plateMax === requiredMinMm
                    && Boolean((recPart as { minThicknessExclusive?: boolean } | undefined)?.minThicknessExclusive);
                  const shortfallNote = gap != null
                    ? `，差 ${gap}mm`
                    : exactlyOnBound
                      ? "，正好等于这个数，但你要的是严格大于，不算满足"
                      : "";
                  return withRegionNote(`按你的条件查过了 —— ${conditions}

K≤${kTarget.toFixed(2)} 这一条本来就过：这套体系有 ${thicknesses.length} 个档位满足，保温层厚度 ${plateMin}–${plateMax}mm${plateMin !== thinnest || plateMax !== thickest ? `（芯材 ${thinnest}–${thickest}mm）` : ""}。

但你要求「${thicknessRequirement}」，这套体系最厚只有 ${plateMax}mm${shortfallNote || "，达不到你的下限"}。

要更厚的构造，得换复合构造的体系（例如 CB/G/Y 型，聚苯板叠 VICP 板可以做到 90mm 以上），或者按非标规格确认。想让我按「厚度优先」重选一套吗？`);
                }
              }
              catch { /* 查不到就退回通用文案 */ }
            }

            /**
             * 「这套做不到」要说清两件事：做到了多少、换哪套能做。
             * 以前只说「可以放宽或换一套」，客户得自己一个个试；
             * 现在直接给出同部位、同口径下真能达标的另一套，并给出厚度。
             */
            const targetK = Number((recPart as { targetK?: number | null } | undefined)?.targetK ?? 0);
            const alternative = currentMode && targetK > 0
              ? await findAlternativeSystem(app.db, {
                part: partIsRoof ? "ROOF" : "EXTERNAL_WALL",
                mode: currentMode,
                targetK,
                excludeSystemIds: systemIds,
                currentSystemNames: (recPart as { systemScopeNames?: string[] } | undefined)?.systemScopeNames ?? []
              })
              : null;
            // 条件串太长，单独一行；后面两段各说一件事，客户扫一眼就知道「差多少、换什么」
            /**
             * 有最小厚度标准时，要把「本来就低于标准、不给推荐」和「K 真的做不到」分开说，
             * 否则客户看到「都达不到 K≤0.35」会以为数据错——实际是厚度不达标准。
             */
            const minStd = await (async () => {
              try {
                const rows = await app.db.select({ m: systemThicknessRules.minThicknessMm })
                  .from(systemThicknessRules)
                  .where(and(
                    inArray(systemThicknessRules.systemId, systemIds.length ? systemIds : [""]),
                    eq(systemThicknessRules.calculationMode, currentMode ?? "EQUIVALENT"),
                    eq(systemThicknessRules.status, "PUBLISHED")
                  ));
                return rows.length ? Math.max(...rows.map(r => Number(r.m ?? 0))) : null;
              }
              catch { return null; }
            })();
            const minNote = minStd
              ? `\n\n注：这套体系的标准最小保温板厚度是 **${minStd}mm**（热工汇总表），低于这个厚度的档位不作为推荐。`
              : "";
            const headline = `按你的条件查过了 —— ${conditions}\n\n这套${modeName ? `${modeName}口径` : "口径"}下 ${currentCount} 个档位，都达不到 K≤${targetK.toFixed(2)}。${minNote}`;
            if (!alternative) {
              return `${headline}\n\n要么把 K 放宽一点，要么换一套系统——你给个能接受的上限，我按上限重新筛。`;
            }
            /**
             * 同族换型号（I 型做不到、II 型能做）是最省事的方案，
             * 说「同族的」客户就知道构造没变、只是型号升一级，不用重新理解一遍系统。
             */
            const hint = alternative.sameFamily
              ? `同族的「${alternative.systemName}」可以做到 **${alternative.thicknessMm}mm**（K=${alternative.kValue.toFixed(3)}），要我换过去重算吗？`
              : `换成「${alternative.systemName}」可以做到 **${alternative.thicknessMm}mm**（K=${alternative.kValue.toFixed(3)}），要我换过去重算吗？`;
            return `${headline}\n\n${hint}`;
          }
          if (otherCount > 0) {
            return `这套系统${modeName ? `没有${modeName}口径的数据` : "这个口径没有数据"}，档位是按${otherName}口径标的。\n\n要我按${otherName}算一遍吗？说「按${otherName}算」就行。`;
          }
          return `${conditions ? `按你的条件查过了 —— ${conditions}` : "按你说的条件查过了"}，暂时没有能直接用的档位。\n\n这套系统两个口径下都没有可用档位，建议换一套；也可以放宽 K 我再查一遍。`;
        })());
      // 客户要的是对比，就把推荐语换成对比结论
      if (compareNarrative)
        fullText = compareNarrative;
      await writeStreamedDelta(reply, fullText);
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
      // 参考回答是整段生成、一次性推送，可以在这里剔掉「请人工核对/已留空」这类内部备注
      fullText = stripInternalReviewNotes(referenceText);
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
      // 只保留默认构造：表格与推荐结论口径一致
      referencePages = filterReferencePagesByConstructionCodes(referencePages,
        await loadDefaultSchemeCodeSet(app.db, (selectionTaskForSse?.parts ?? []).flatMap(item => item.systemScope ?? [])));
      if (referencePages.length && !storedComparison) writeSse(reply, "reference_pages", { referencePages });
    }
    streamUsage = await result.usage;
    if (referenceFacts) {
      fullText = validateAnswerFacts(text, referenceFacts).passed ? text : guideUnclearReply(referenceFacts.canonicalAnswers[0]!, selectionTurn?.followUp);
      writeSse(reply, "delta", { text: fullText });
      referencePages = referenceQuery?.referencePages ?? [];
      referencePages = filterReferencePagesByConstructionCodes(referencePages,
        await loadDefaultSchemeCodeSet(app.db, (selectionTaskForSse?.parts ?? []).flatMap(item => item.systemScope ?? [])));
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
    } else if (domainDecision?.semantic?.calculationRead
      /**
       * 选型已经出了候选时，不能走「读取计算记录」这条——
       * 它只会回一句「已按您选定的口径把这套体系的档位整理好了」，
       * 既不写口径、也不写几个档位，客户对比当量和分层时看到的是同一句话，
       * 会以为分层没生效（实测会话 cb5dbf2b / 口径对比 ①②）。
       */
      && (selectionRecommend?.candidates?.length ?? 0) === 0) {
      onToolRoute("backend:calculation_read");
      progress.start("calculation_read");
      const { readConversationCalculation } = await import("./conversation-calculation.service.js");
      fullText = (await readConversationCalculation({ ...solutionContext, userMessage: content, taskState: taskDecision.state })).answer;
      progress.complete("calculation_read");
      writeSse(reply, "delta", { text: fullText });
    } else if (recalcIntent && (selectionRecommend?.candidates?.length ?? 0) === 0) {
      /**
       * 「把 D4-1 的岩棉改到 55mm，K 是多少」这类追问，图集里没有对应档位，
       * 以前只能回「资料里没对应上」。这里按图集的分层数据重算：
       * 芯材换成客户给的厚度，固定层（VICP 板、抗裂/粘结砂浆）保持原值。
       * 只有选型查不到档位时才走这条路——查得到就用图集现成的值，比自算更有依据。
       */
      onToolRoute("backend:thickness_recalc");
      progress.start("thickness_recalc");
      const { recalculateConstructionWithThickness } = await import("../thermal/construction-thickness-recalc.service.js");
      const recalc = await recalculateConstructionWithThickness(app, recalcIntent);
      fullText = recalc.ok
        ? [
            `按构造 **${recalc.code}**（${recalc.systemName || "图集构造"}）重算：把 ${recalc.coreLayerName} 取 **${recalc.coreThicknessMm}mm**，其余层按图集原值不动。`,
            "",
            ...recalc.layers
              .filter(layer => layer.resistance != null)
              .map(layer => `- ${layer.name} ${layer.thicknessMm}mm，λ=${layer.lambda ?? "—"}${layer.correction && layer.correction !== 1 ? `，α=${layer.correction}` : ""} → R=${(layer.resistance ?? 0).toFixed(3)}`),
            "",
            `ΣR = ${recalc.sumResistance.toFixed(3)}，R0 = ${recalc.sumResistance.toFixed(3)} + 0.11 + 0.04 = ${recalc.totalResistance.toFixed(3)} (m²·K)/W`,
            `**K = ${recalc.kValue.toFixed(3)} W/(m²·K)**`,
            "",
            `保温板成品厚度 = ${recalc.coreThicknessMm} + ${recalc.fixedLayerMm} = **${recalc.plateThicknessMm}mm**（固定层为 VICP 板与抗裂/粘结砂浆，不随芯材变）`,
            "",
            recalc.nearestTier
              ? `图集里本来就有 ${recalc.nearestTier.thicknessMm}mm 这一档（标注 K=${recalc.nearestTier.kValue.toFixed(3)}），与上面的重算结果${Math.abs(recalc.nearestTier.kValue - recalc.kValue) < 0.005 ? "一致" : "基本一致"}，可选图集档或按重算值走。`
              : `${recalc.coreThicknessMm}mm 这一档图集里没有，上面的数值是按该构造的层数据算出来的；需要出报告或复核某一层，直接说。`
          ].join("\n")
        : recalc.message;
      progress.complete("thickness_recalc");
      writeSse(reply, "delta", { text: fullText });
    } else if (directCalculation && calcRequestActionable) {
      onToolRoute("backend:thermal_calculate");
      progress.start("calculation");
      const { calculateConversationModel } = await import("./conversation-calculation.service.js");
      const calculated = await calculateConversationModel({ ...solutionContext, userMessage: content, taskState: taskDecision.state,
        onEvent: (event, data) => writeSse(reply, event, data) });
      progress.complete("calculation");
      fullText = calculated.answer;
      writeSse(reply, "delta", { text: fullText });
    } else if (await thicknessFirstAnswer) {
      fullText = (await thicknessFirstAnswer) ?? "";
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
      /**
       * 客户要「推荐个产品」但没给部位和指标时，补一句条件引导：
       * 只给两张产品卡不算推荐，客户无法判断哪个适合自己。
       * 模型已经问到部位或 K 的，不再追加，避免一轮里连问两遍。
       */
      if (productRead.facts.mode !== "TECHNICAL" && shouldAppendRecommendationAsk(fullText, content)) {
        fullText = `${fullText.trim()}\n\n${productRecommendationAsk(content)!}`;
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
    /**
     * 这一轮是否停在「选系统」：停了就把总系统选项一起带出去（存库 + done 事件各一份）。
     * App 靠它弹单选卡；不带的话客户端只能看到一句「用哪套保温系统？」。
     * 只列总系统（族），具体型号由后端按 I 型优先默认，客户不需要看到型号。
     */
    /**
     * 卡片只在「这一轮真的在问系统」时下发。
     * 以前只看「有没有部位还没选系统」：客户一句话报了城市+K+口径、系统还没轮到问，
     * 卡片就先弹出来了，客户点了系统却还在被问「居住还是公建」——看着就像选了没反应。
     */
    const systemAskNow = selectionTaskForSse?.progress?.nextAsk
      ? (selectionTaskForSse.progress.nextAsk as { kind?: string }).kind === "system"
      : selectionTaskForSse?.progress?.nextMissingFields?.[0]?.field === "systemScope";
    const pendingSystemChoices = systemAskNow
      && selectionTaskForSse?.parts?.some(part => !(part.systemScope?.length ?? 0))
      ? systemFamilyOptions() : null;
    const metadata = {
      queryScope: { id: conversation.id, userId: user.id, projectId: conversation.projectId, clientApp: conversation.clientApp },
      ...(pendingSystemChoices ? { systemChoices: pendingSystemChoices } : {}),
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
    if (referenceCandidates && !offTopicTurn && shouldPushSelectionTables({ hasPayload: true, storedComparison, reportQueued })) {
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
            // 偏题轮不推推荐表和对比：客户问「出个报价」时只该看到那句话，不该顺带甩一张选型表
            if (!referencePages.length && !offTopicTurn && shouldPushSelectionTables({ hasPayload: true, storedComparison, reportQueued })) {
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
      ...(pendingSystemChoices ? { systemChoices: pendingSystemChoices } : {}),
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
