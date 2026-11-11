import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";

const schema = z.object({ purpose: z.enum(["DETAILS", "PROVENANCE", "INPUT_REQUIREMENTS", "OTHER"]),
  method: z.enum(["LAYERED", "EQUIVALENT"]).nullable(), evidence: z.string().min(1).max(2000),
  confidence: z.number().min(0).max(1) }).strict();

const requirementSchema = z.object({ purpose: z.enum(["INPUT_REQUIREMENTS", "OTHER"]),
  evidence: z.string().min(1).max(2000), confidence: z.number().min(0).max(1) }).strict();

/** 只确认用户在问缺什么；不能修复计算输入、选择模型或授予新运算权限。 */
export function bindCalculationRequirements(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const read = requirementSchema.safeParse(raw);
  if (!read.success || read.data.purpose !== "INPUT_REQUIREMENTS" || read.data.confidence < .9
    || read.data.evidence !== message || semantic.confidence < .8 || semantic.intent !== "THERMAL_CALCULATE"
    || semantic.requestedEffect !== "CALCULATE" || semantic.complianceCheck?.required) return semantic;
  return { ...semantic, intent: "REFERENCE_DETAIL" as const, requestedEffect: "READ_ONLY" as const,
    queryContext: "CURRENT_TURN" as const, unresolved: null, effectRequest: null, calculationRequest: null, pageQuery: null,
    productQuery: null, parameterQuery: null, productContinuation: null, factRead: null, queryBasis: null,
    referenceReadFields: null, constraintPatch: [], reference: { scope: "NONE" as const, revision: null, items: [] },
    calculationRead: { purpose: "INPUT_REQUIREMENTS" as const, method: null, evidence: message } };
}
export async function reviewCalculationRequirements(model: LanguageModel, message: string, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `只核对完整原话是否在询问能否计算、计算前需要什么或还缺什么条件。输出JSON：${JSON.stringify(z.toJSONSchema(requirementSchema))}。只有阅读输入要求、核对可算条件而尚未要求立即得到新结果时为INPUT_REQUIREMENTS。明确要求现在实际算出数值、算一遍或重算，即使附带缺参说明也为OTHER；不能用只读目标代替其计算请求。不输出身份、参数、结论或执行授权。evidence完整复制原话。`,
    prompt: message });
  return result.object;
}

/** 仅区分读取计算的目的；不生成参数、正式模型身份或重新计算权限。 */
export function canReviewCalculationRead(semantic: DomainTurnSemantic) {
  return semantic.requestedEffect === "READ_ONLY" && semantic.relation === "CONTINUE"
    && (semantic.intent === "REFERENCE_DETAIL" || semantic.intent === "KNOWLEDGE_EXPLAIN")
    && (!!semantic.calculationRead || semantic.factRead?.mode === "EXPLAIN")
    && !semantic.calculationRequest && !semantic.pageQuery && !semantic.parameterQuery && !semantic.productQuery
    && !semantic.productContinuation && !semantic.effectRequest && !semantic.complianceCheck?.required
    && !semantic.constraintPatch.length && !semantic.reference.items.length;
}
export function bindCalculationReadGoal(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!canReviewCalculationRead(semantic) || !parsed.success || parsed.data.purpose === "OTHER"
    || parsed.data.confidence < .9 || parsed.data.evidence !== message) return semantic;
  return { ...semantic, factRead: null, calculationRead: { evidence: message, purpose: parsed.data.purpose, method: parsed.data.method } };
}
export async function reviewCalculationReadGoal(model: LanguageModel, message: string, semantic: DomainTurnSemantic, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `只判断本轮对已计算结果的只读问题。输出JSON：${JSON.stringify(z.toJSONSchema(schema))}。DETAILS要查看上次实际计算的过程、公式或各层参数；PROVENANCE核对结果究竟来自计算还是原表；INPUT_REQUIREMENTS询问计算需要哪些条件、厚度作用于板材还是芯材，或切换计算方法前要提供什么；OTHER为新数值查询、产品介绍、操作、实际重新计算、概念插话等。method仅在用户明确说了分层或整体当量方法时填写，否则null。不能将问芯材所需条件当成问旧结果来源。只评价阅读目标，不输出身份、数值、工程结论、授权或完整回答。evidence完整复制当前原话。`,
    prompt: JSON.stringify({ message, proposal: semantic.calculationRead ?? semantic.factRead }) });
  return bindCalculationReadGoal(message, semantic, result.object);
}
