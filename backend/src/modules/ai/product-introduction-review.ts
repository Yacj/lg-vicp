import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";
import { constructionCodes } from "./reference-candidate-selection.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";

const schema = z.object({ goal: z.enum(["INTRODUCTION", "CUSTOMER_INTRODUCTION", "UNCHANGED"]), name: z.string().min(1).max(200).nullable(),
  scope: z.enum(["IDENTITY", "CATALOG"]).default("IDENTITY"),
  confidence: z.number().min(0).max(1), evidence: z.string().min(1).max(2000) }).strict();

/** 复核产品介绍与构造解释/需求问询的目标区别，不接管具体构造、核数、比较或操作。 */
export function needsProductIntroductionReview(message: string, original: DomainTurnSemantic) {
  const explanation = original.intent === "KNOWLEDGE_EXPLAIN" && original.factRead?.mode === "EXPLAIN"
    && original.factRead.metric == null && !original.factRead.historyClaim;
  const advice = original.intent === "SOLUTION_ADVICE" && original.adviceMode === "GENERAL_REFERENCE"
    && !original.factRead && !original.ambiguity.length && !original.unresolved;
  return (original.readGoal == null || original.readGoal === "PRODUCTS") && (explanation || advice)
    && original.requestedEffect === "READ_ONLY" && !original.productContinuation && !original.comparison
    && !original.pageQuery && !original.parameterQuery && !original.productQuery && !original.effectRequest
    && !original.calculationRequest && !original.calculationRead && !original.complianceCheck?.required
    && !original.constraintPatch.length && original.reference.scope === "NONE" && !original.reference.items.length
    && !constructionCodes(message).length && !describeNumberRoles(message).some(number => number.role === "THERMAL_TARGET" || number.role === "UNKNOWN");
}

export function bindProductIntroduction(message: string, original: DomainTurnSemantic, raw: unknown) {
  const result = schema.safeParse(raw);
  if (!needsProductIntroductionReview(message, original) || !result.success || result.data.goal === "UNCHANGED"
    || result.data.confidence < .9 || !message.includes(result.data.evidence)
    || original.intent === "SOLUTION_ADVICE" && (original.confidence < .8 || result.data.evidence !== message)
    || result.data.scope === "IDENTITY" && (!result.data.name || !message.includes(result.data.name))
    || result.data.scope === "CATALOG" && result.data.name != null) return undefined;
  return { ...original, intent: "PRODUCT_DISCOVERY" as const, factRead: null, productContinuation: null,
    referenceReadFields: null, queryBasis: null, adviceMode: null, guidance: null,
    ...(result.data.goal === "CUSTOMER_INTRODUCTION" ? { audience: "SALES" as const } : {}),
    productQuery: { scope: result.data.scope, entityText: result.data.name,
      granularity: result.data.scope === "CATALOG" ? "CATALOG" as const : "PRODUCT" as const,
      readStyle: "OVERVIEW" as const, evidence: result.data.evidence } };
}

export async function reviewProductIntroduction(model: LanguageModel, message: string, original: DomainTurnSemantic, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `独立核验本轮输出目标是否为了解产品或准备给客户的产品介绍。输出JSON：${JSON.stringify(z.toJSONSchema(schema))}。goal只判断需要的交付内容：INTRODUCTION为直接了解产品；CUSTOMER_INTRODUCTION为准备向客户讲解产品的内容或产品介绍话术，即使用户征询沟通建议，也需要先读产品事实，而非仅收集客户需求。只泛指本公司产品且未给具体名称用scope=CATALOG/name=null；提到实际名称、类型或疑似错名必须IDENTITY，name逐字取原话，不能改名或把专名当泛称。向客户介绍产品与向客户了解需求是不同目标：用户要产品介绍，即使提到客户期待的效果，也不能仅回复需求清单；但QUESTIONS类需求（向客户了解哪些情况）、代拟向客户收集信息的询问句、下一步准备、询价、核对宣传承诺、具体构造核数/比较/操作才用UNCHANGED。不要把CUSTOMER_INTRODUCTION也归入UNCHANGED。evidence复制完整本轮原话；不补正式身份、数值、资料或别名，不因只有一个目录产品猜名称。confidence只评价本轮表达目标和名称范围的语言清晰度，不评价产品资料是否完整、现场条件是否齐全或效果能否满足；这些由后端读取资料后回答。泛指本公司产品本身就是有效范围，无须先知道型号；不能仅因没有型号降低语言判断的置信度。有真实歧义用UNCHANGED，不能为执行提高置信度。`,
    prompt: JSON.stringify({ message, readGoal: original.readGoal, factRead: original.factRead }) });
  return bindProductIntroduction(message, original, result.object);
}
