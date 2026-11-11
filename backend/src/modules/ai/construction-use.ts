import { z } from "zod";
import { groundedPageAttribute, explicitApplicationPart } from "../../shared/confirmed-page-query.js";
import { currentConsultationField, type ConsultationHistory, type ConsultationScope } from "./consultation-guidance.js";

export const constructionUseSchema = z.object({ text: z.string().min(1).max(100), evidence: z.string().min(1).max(2000),
  part: z.enum(["EXTERNAL_WALL", "ROOF"]).nullable().optional() }).strict();
const contextSchema = z.object({ text: z.string().min(1).max(100), createdAt: z.iso.datetime(),
  part: z.enum(["EXTERNAL_WALL", "ROOF"]).optional() }).strict();
export type ConstructionUse = z.infer<typeof contextSchema>;
export function previousConstructionUse(rows: ConsultationHistory, conversation: ConsultationScope, now = Date.now()) {
  const parsed = contextSchema.safeParse(currentConsultationField(rows, conversation, "constructionUse", now));
  return parsed.success && now >= Date.parse(parsed.data.createdAt) && now - Date.parse(parsed.data.createdAt) <= 24 * 3600_000
    ? parsed.data : undefined;
}
/** 用户用途只是需求线索，不是产品/构造适用性的证据。 */
export function bindConstructionUse(message: string, semantic: { constructionUse?: z.infer<typeof constructionUseSchema> | null;
  relation: string; confidence: number }, previous?: ConstructionUse): ConstructionUse | undefined {
  if (semantic.relation === "CANCEL") return undefined;
  const patch = semantic.constructionUse;
  if (patch && semantic.confidence >= .8 && message.includes(patch.evidence) && patch.evidence.includes(patch.text)) {
    const literalPart = groundedPageAttribute("applicationPart", patch.text);
    const part = literalPart === "EXTERNAL_WALL" || literalPart === "ROOF" ? literalPart
      : patch.part && explicitApplicationPart(patch.text)?.value === patch.part ? patch.part : undefined;
    return { text: patch.text, ...(part ? { part } : {}),
      createdAt: previous?.text === patch.text ? previous.createdAt : new Date().toISOString() };
  }
  return semantic.relation === "SWITCH_TOPIC" ? undefined : previous;
}
export function unverifiedConstructionUse(use?: ConstructionUse) {
  return use && !use.part && !groundedPageAttribute("applicationPart", use.text) ? use : undefined;
}
export function constructionUseQuestion(use: ConstructionUse, goal?: { requestedEffect: string; reportRead?: unknown; reportType?: unknown }, continuing = false) {
  if (goal?.requestedEffect === "REPORT_GENERATION" || goal?.reportRead || goal?.reportType)
    return `${use.text}这块我还没法直接整理成正式方案。先对上节点图、做法编号，或已经确认过的适用资料，我再帮你核对；其他部位的做法不能拿来顶替。你已经说过的不用再重复，也可以先看板材本身的参数。`;
  if (continuing) return `好的，${use.text}我接着帮你看。做法要对上节点图或者做法编号，才好判断适不适合；你手头有的话直接发我就行。暂时没有的话，我先按板材参数帮你看一版。`;
  return `${use.text}这边我可以先帮你看厚度和保温参数。做法要能对上对应节点图或做法编号，才好判断怎么选，不能直接套用其他部位的方案。`;
}
