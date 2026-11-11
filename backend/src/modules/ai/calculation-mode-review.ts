import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";

const schema = z.object({ mode: z.enum(["LAYERED", "EQUIVALENT"]).nullable(), confidence: z.number().min(0).max(1),
  evidence: z.string().min(1).max(2000) }).strict();

/** 仅核对运算方法，不签发执行授权、不修改模型身份、厚度或工程规则。 */
export function bindCalculationMode(message: string, semantic: DomainTurnSemantic, raw: unknown) {
  const review = schema.safeParse(raw);
  if (!review.success || review.data.confidence < .9 || review.data.evidence !== message || !semantic.calculationRequest
    || semantic.intent !== "THERMAL_CALCULATE" || semantic.requestedEffect !== "CALCULATE") return undefined;
  if (review.data.mode == null && semantic.relation !== "CONTINUE" && semantic.relation !== "REFINE") return undefined;
  return { ...semantic, calculationRequest: { ...semantic.calculationRequest, mode: review.data.mode } };
}

export async function reviewCalculationMode(model: LanguageModel, message: string, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `仅从用户完整原话理解这次明确指定的热工计算方法，输出JSON：${JSON.stringify(z.toJSONSchema(schema))}。整体当量计算为EQUIVALENT，逐材料层计算为LAYERED；明确方法也可以包含在用户所指的做法名称中。没有指定、只说沿用/其他不变或改厚时mode=null，由Backend核验已有计算方法。不把整面墙/整构造当成整体当量法，分层法也能计算整面墙。否定某方法不等于选择另一方法；语义不确定降低confidence，不猜。evidence必须复制完整原话。不得输出模型/层/产品身份、厚度、工程值或执行授权。`, prompt: message });
  return result.object;
}
