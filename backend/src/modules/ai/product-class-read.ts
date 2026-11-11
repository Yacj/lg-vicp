import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { requestedSpecClasses } from "./ai-knowledge-load.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";
import { productClassFiltersSchema, productClassEvidenceMatches } from "./product-class-filter.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";

const reviewSchema = z.object({ goal: z.enum(["INTRODUCTION", "PARAMETERS", "COMPARISON"]), classes: productClassFiltersSchema,
  confidence: z.number().min(0).max(1), evidence: z.string().min(1).max(2000) }).strict();

/** 完整且一致的主提案直接走原Policy；不对已明确的目标重复增加模型判断门槛。 */
export function productClassReadIsComplete(message: string, semantic: DomainTurnSemantic) {
  const expected = requestedSpecClasses(message), filters = semantic.productQuery?.classFilters;
  return !!expected.length && !!filters && filters.length === expected.length
    && !describeNumberRoles(message).some(number => number.role !== "SCHEME_CODE_PART")
    && new Set(filters.map(item => item.value)).size === expected.length && productClassEvidenceMatches(message, filters)
    && filters.every(item => expected.some(value => value.specClass === item.value))
    && semantic.readGoal === "PARAMETERS" && (semantic.productQuery?.readStyle === "PARAMETERS" || semantic.productQuery?.readStyle === "COMPARISON");
}


/** 型号只作为原话筛选，不赋予目录ID或可销售身份；每个包含/排除条件均保留独立证据。 */
export function bindProductClassRead(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const result = reviewSchema.safeParse(raw), expected = requestedSpecClasses(message);
  if (!result.success || result.data.confidence < .9 || result.data.evidence !== message || !semantic.productQuery
    || semantic.requestedEffect !== "READ_ONLY" || semantic.intent !== "PRODUCT_DISCOVERY" && semantic.intent !== "PRODUCT_DETAIL"
    || semantic.pageQuery || semantic.parameterQuery || semantic.factRead || semantic.effectRequest || semantic.calculationRequest
    || semantic.constraintPatch.length || semantic.reference.scope !== "NONE" || semantic.reference.items.length
    || describeNumberRoles(message).some(number => number.role !== "SCHEME_CODE_PART")
    || !expected.length || result.data.classes.length !== expected.length || new Set(result.data.classes.map(item => item.value)).size !== expected.length
    || !productClassEvidenceMatches(message, result.data.classes)
    || result.data.classes.some(item => !expected.some(value => value.specClass === item.value))) return undefined;
  return { ...semantic, intent: result.data.goal === "INTRODUCTION" ? "PRODUCT_DISCOVERY" as const : "PRODUCT_DETAIL" as const,
    readGoal: result.data.goal === "INTRODUCTION" ? "PRODUCTS" as const : "PARAMETERS" as const,
    productQuery: { ...semantic.productQuery, classFilters: result.data.classes,
      readStyle: result.data.goal === "INTRODUCTION" ? "OVERVIEW" as const : result.data.goal } };
}

export async function reviewProductClassRead(model: LanguageModel, message: string, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `仅核对产品型号咨询的读取目标和本轮型号范围，输出JSON：${JSON.stringify(z.toJSONSchema(reviewSchema))}。INTRODUCTION是简短概览，PARAMETERS是核对具体参数，COMPARISON是并排比较。classes逐项保留用户明确包含/排除的型号；一型/1型/I型为I，二型/2型/II型为II，三型/3型/III型为III。每项evidence仅摘取一个型号的原字，不包含另一个型号；INCLUDE/EXCLUDE由完整原话的肯定/否定关系决定。不能遗漏型号、把排除变包含，或补用户未提过的型号。整体evidence复制完整原话。不输出产品ID、工程值、优劣结论或操作授权。`, prompt: message });
  return result.object;
}
