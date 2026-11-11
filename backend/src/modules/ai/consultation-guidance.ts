import { z } from "zod";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import type { ThermalQueryState } from "../thermal/thermal-query-state.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";
import { groundedPageAttribute } from "../../shared/confirmed-page-query.js";

const preference = z.enum(["INSULATION", "HEAT_PROTECTION", "THIN"]);
export const guidancePatchSchema = z.object({
  preferences: z.array(z.object({ kind: preference, operation: z.enum(["SET", "REMOVE"]), evidence: z.string().min(1).max(300) }).strict()).max(3),
  application: z.object({ value: z.enum(["EXTERNAL_WALL", "ROOF"]), evidence: z.string().min(1).max(300) }).strict().nullable(),
  evidence: z.string().min(1).max(2000)
}).strict();
const contextSchema = z.object({ createdAt: z.iso.datetime(), preferences: z.array(preference).max(3),
  application: z.enum(["EXTERNAL_WALL", "ROOF"]).optional() }).strict();
export type GuidanceContext = z.infer<typeof contextSchema>;
export type ConsultationScope = { id: string; userId: string; clientApp: string; projectId: string | null };
export type ConsultationHistory = readonly { metadata: unknown; createdAt: Date }[];

/** 只读取紧邻、本人同端同项目的咨询状态；未知消息不能恢复更早的偏好。 */
export function currentConsultationField(rows: ConsultationHistory, conversation: ConsultationScope, field: string, now = Date.now()): unknown {
  const row = rows[0], metadata = row?.metadata as { queryScope?: ConsultationScope; backendDecision?: Record<string, unknown> } | null;
  if (!row || metadata?.queryScope?.id !== conversation.id || metadata.queryScope.userId !== conversation.userId
    || metadata.queryScope.clientApp !== conversation.clientApp || metadata.queryScope.projectId !== conversation.projectId
    || !Number.isFinite(row.createdAt.getTime()) || now < row.createdAt.getTime() || now - row.createdAt.getTime() > 24 * 3600_000) return undefined;
  return metadata.backendDecision?.[field];
}
export function previousGuidance(rows: ConsultationHistory, conversation: ConsultationScope, now = Date.now()) {
  const parsed = contextSchema.safeParse(currentConsultationField(rows, conversation, "guidanceContext", now));
  return parsed.success && now >= Date.parse(parsed.data.createdAt) && now - Date.parse(parsed.data.createdAt) <= 24 * 3600_000 ? parsed.data : undefined;
}
/** 偏好不产生数值限值、产品身份或副作用；每次修改仍须本轮连续原话证据。 */
export function mergeGuidance(message: string, semantic: DomainTurnSemantic, previous?: GuidanceContext): GuidanceContext | undefined {
  if (semantic.relation === "CANCEL" || semantic.relation === "SWITCH_TOPIC" && !semantic.guidance) return undefined;
  const old = semantic.relation === "CONTINUE" || semantic.relation === "REFINE" ? previous : undefined;
  const patch = semantic.guidance;
  if (!patch) return semantic.requestedEffect === "READ_ONLY" || semantic.requestedEffect === "QUERY" ? old : undefined;
  if (semantic.intent !== "PRODUCT_DISCOVERY" || semantic.requestedEffect !== "READ_ONLY" || semantic.confidence < .9
    || semantic.productQuery?.scope !== "CATALOG" || describeNumberRoles(message).length > 0
    || semantic.effectRequest || semantic.pageQuery || semantic.parameterQuery || semantic.calculationRequest || semantic.complianceCheck?.required
    || semantic.constraintPatch.length || semantic.reference.scope !== "NONE" || semantic.reference.items.length
    || !message.includes(patch.evidence) || patch.preferences.some(p => !message.includes(p.evidence))
    || patch.application && !message.includes(patch.application.evidence)) return undefined;
  const preferences = new Set(old?.preferences ?? []);
  for (const change of patch.preferences) if (change.operation === "REMOVE") preferences.delete(change.kind); else preferences.add(change.kind);
  return { createdAt: old?.createdAt ?? new Date().toISOString(), preferences: [...preferences], application: patch.application?.value ?? old?.application };
}
export function guidanceQueryBase(context?: GuidanceContext): ThermalQueryState | undefined {
  if (!context?.application) return undefined;
  return { applicationPart: context.application, preferences: { ...(context.preferences.includes("THIN") ? { preferThinner: true } : {}) } };
}
/** 模型复述旧偏好不是本轮变更；只移除与已核验状态完全相同的重复项，仍由Backend继承原值。 */
export function guidanceQueryDelta(message: string, query: NonNullable<DomainTurnSemantic["pageQuery"]>, context: GuidanceContext) {
  return { ...query, constraints: query.constraints.filter(item => !(item.type === "ENTITY" && item.field === "applicationPart"
    && item.operation === "SET" && item.entityText && !message.includes(item.evidence)
    && groundedPageAttribute("applicationPart", item.entityText) === context.application)),
  preferences: query.preferences.filter(item => !(item.field === "preferThinner" && item.enabled && context.preferences.includes("THIN")
    && !message.includes(item.evidence))) };
}
export function guidanceQuestion(context: GuidanceContext) {
  return !context.application ? "你主要打算用在外墙，还是屋面？"
    : context.application === "EXTERNAL_WALL" ? "墙体是什么材料？不清楚的话，也可以先看现有参考做法。"
      : "准备做平屋面还是坡屋面？不确定的话，可以先看资料里有哪些做法。";
}
export function guidancePreferenceText(context: GuidanceContext) {
  const labels = context.preferences.map(value => ({ INSULATION: "保温表现", HEAT_PROTECTION: "隔热需求", THIN: "较小的保温层厚度" })[value]);
  return labels.length ? `我会把${labels.join("、")}作为优先考虑的方向，具体效果再按同条件的资料核对。` : "可以，我先按使用位置帮你缩小范围。";
}
