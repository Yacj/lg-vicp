import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";
import { constructionCodes } from "./reference-candidate-selection.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";

const schema = z.object({ scope: z.enum(["GENERAL_CATALOG", "KEEP"]), confidence: z.number().min(0).max(1),
  evidence: z.string().min(1).max(2000), namedSubject: z.string().nullable(),
  readStyle: z.enum(["OVERVIEW", "PARAMETERS", "COMPARISON"]).nullable().optional() }).strict();

/** 首次命名产品的参数读取不依赖历史；只删除与读取目标完全重复的续问外壳。 */
export function normalizeInitialProductRead(semantic: DomainTurnSemantic) {
  const continuation = semantic.productContinuation;
  if (semantic.relation !== "NEW" || semantic.queryContext !== "CURRENT_TURN"
    || semantic.intent !== "PRODUCT_DETAIL" || semantic.requestedEffect !== "READ_ONLY" || semantic.readGoal !== "PARAMETERS"
    || semantic.productQuery?.scope !== "IDENTITY" || !semantic.productQuery.entityText
    || continuation?.action !== "PARAMETERS" || continuation.field != null || continuation.match !== "READ"
    || semantic.pageQuery || semantic.parameterQuery || semantic.factRead || semantic.calculationRequest || semantic.calculationRead
    || semantic.effectRequest || semantic.complianceCheck?.required || semantic.reference.scope !== "NONE"
    || semantic.reference.items.length || semantic.constraintPatch.length) return semantic;
  return { ...semantic, productContinuation: null };
}

/** 只核对泛指和名称的区别；不删除任何数值/方案条件，不决定正式身份。 */
export function canReviewProductScope(message: string, semantic: DomainTurnSemantic) {
  return (semantic.intent === "PRODUCT_DISCOVERY" || semantic.intent === "PRODUCT_DETAIL") && semantic.requestedEffect === "READ_ONLY"
    && !!semantic.productQuery && (semantic.productQuery.scope === "IDENTITY" || semantic.productContinuation?.action === "REPHRASE"
      || semantic.productQuery.scope === "CATALOG" && !semantic.productQuery.readStyle && !semantic.productContinuation)
    && !semantic.pageQuery && !semantic.parameterQuery && !semantic.factRead && !semantic.calculationRequest
    && !semantic.calculationRead && !semantic.effectRequest && !semantic.complianceCheck?.required
    && !semantic.constraintPatch.length && semantic.reference.scope === "NONE" && !semantic.reference.items.length
    && !describeNumberRoles(message).length && !constructionCodes(message).length;
}

export function bindProductScope(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const review = schema.safeParse(raw);
  if (!canReviewProductScope(message, semantic) || !review.success
    || review.data.confidence < .9 || !message.includes(review.data.evidence)) return semantic;
  const readStyle = semantic.productQuery?.readStyle ?? review.data.readStyle ?? undefined;
  // 泛称提案中的实际专名不能因阅读目标复核而被留在全目录；这里只收窄原话名称，不绑定正式ID。
  if (semantic.productQuery?.scope === "CATALOG" && review.data.scope === "KEEP" && review.data.namedSubject
    && message.includes(review.data.namedSubject))
    return { ...semantic, productQuery: { ...semantic.productQuery, scope: "IDENTITY" as const, entityText: review.data.namedSubject,
      granularity: "PRODUCT" as const, ...(readStyle ? { readStyle } : {}) } };
  if (review.data.scope !== "GENERAL_CATALOG" || review.data.namedSubject != null)
    return !semantic.productQuery?.readStyle && readStyle ? { ...semantic, productQuery: { ...semantic.productQuery!, readStyle } } : semantic;
  return { ...semantic, intent: "PRODUCT_DISCOVERY" as const, productContinuation: null, queryContext: "CURRENT_TURN" as const,
    productQuery: { ...semantic.productQuery!, scope: "CATALOG" as const, entityText: null, granularity: "CATALOG" as const, evidence: review.data.evidence,
      ...(readStyle ? { readStyle } : {}) } };
}

export function productScopeNameFragment(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const result = schema.safeParse(raw);
  return canReviewProductScope(message, semantic) && result.success && result.data.scope === "KEEP" && result.data.confidence >= .9
    && result.data.namedSubject && message.includes(result.data.evidence) && message.includes(result.data.namedSubject)
    && (semantic.productQuery?.scope === "CATALOG" || semantic.productQuery?.entityText?.includes(result.data.namedSubject)) ? result.data.namedSubject : undefined;
}

export async function reviewProductScope(model: LanguageModel, message: string, semantic: DomainTurnSemantic, abortSignal: AbortSignal,
  onNameFragment?: (name: string) => void) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `置信度只评价泛称、专名和阅读目标的语言理解，不评价该名称是否在资料中。判断这轮产品咨询的对象范围及需要概览还是参数。输出JSON：${JSON.stringify(z.toJSONSchema(schema))}。readStyle：概括介绍为OVERVIEW，索取厚度、保温参数等技术数据为PARAMETERS，要求并排比较已指定产品为COMPARISON；不能可靠判断则null。即使是泛指本公司现有产品，也可以要求参数，不能一律当概览。GENERAL_CATALOG只适用于没有具体产品/体系/类别名称、没有型号/数值条件的泛称或明确表示不知道名称想先了解目录的请求；namedSubject=null。对实际名称、疑似错名、类型名称、指定材料或对已明确产品的指代追问，必须KEEP，namedSubject摘取原话名称；不把不认识的专名当泛称。仅改写上一轮产品介绍不扩大范围。evidence必须逐字连续取当前原话，不补事实、身份、参数、授权或提高原语义置信度。`,
    prompt: JSON.stringify({ message, proposal: semantic.productQuery, continuation: semantic.productContinuation }) });
  const fragment = productScopeNameFragment(message, semantic, result.object);
  if (fragment) onNameFragment?.(fragment);
  return bindProductScope(message, semantic, result.object);
}

const nameReadSchema = z.object({ readRequested: z.boolean(), confidence: z.number().min(0).max(1),
  evidence: z.string().min(1).max(2000) }).strict();
/** 用户重述刚才的唯一建议名称，只复核是否要求先查看资料；不确认可售身份或建立别名。 */
export function bindProductNameRead(message: string, semantic: DomainTurnSemantic, name: string, raw: unknown) {
  const result = nameReadSchema.safeParse(raw);
  if (!result.success || !result.data.readRequested || result.data.confidence < .9 || result.data.evidence !== message
    || !canReviewProductScope(message, semantic) || semantic.productQuery?.entityText !== name || !message.includes(name)) return semantic;
  return { ...semantic, confidence: result.data.confidence, ambiguity: [], unresolved: null, clarificationTarget: null,
    queryContext: "CURRENT_TURN" as const };
}
export async function reviewProductNameRead(model: LanguageModel, message: string, semantic: DomainTurnSemantic, name: string, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `只判断用户是否希望先查看其本轮重述的名称对应资料。输出JSON：${JSON.stringify(z.toJSONSchema(nameReadSchema))}。名称来自当前有权资料及上一轮提示，不代表可销售产品。用户可以尚不确定称呼而明确要求先介绍现有资料；这只是文字检索。否定这个名称、举例/转述但未要求查看、比较、参数筛选、换话题或操作请求均不通过。不解释知识、不输出身份或参数。evidence复制完整本轮原话，不为执行提高置信度。`,
    prompt: JSON.stringify({ message, lastSuggestedName: name, proposal: semantic.productQuery }) });
  return bindProductNameRead(message, semantic, name, result.object);
}
