import { currentConfirmedPageLookup } from "./confirmed-page-lookup-state.js";
import { currentConsultationField } from "./consultation-guidance.js";
import { readReferenceFactHistory } from "./reference-fact-history.js";
import { querySolutionCandidates } from "./solution-candidate-query.service.js";
import { thermalQueryStateSchema } from "../thermal/thermal-query-state.js";
import { buildAllowedAnswerFacts } from "./thermal-answer-validation.js";
import { solutionSelectionSummary } from "./solution-selection-summary.js";
import type { ReferenceReadContext } from "./reference-candidate-resolver.service.js";
import { assertSolutionAccess } from "./solution-state.service.js";

/** 查询只展示事实时，继续读取不依赖正式Candidate；始终重查当前来源，不发布候选或操作方案。 */
export async function readCurrentQueryReference(ctx: ReferenceReadContext) {
  const decision = ctx.domainDecision, semantic = decision?.semantic;
  if (!decision || decision.mutation !== "NONE" || !semantic || semantic.requestedEffect !== "READ_ONLY"
    || !["REFERENCE_VIEW", "REFERENCE_DETAIL"].includes(decision.intent) || semantic.relation !== "CONTINUE"
    || semantic.reference.scope !== "LAST_VISIBLE_CANDIDATES" || semantic.reference.revision != null || ctx.candidateQueryRevision != null
    || semantic.referenceTime === "EARLIER" || semantic.referenceTime === "UNCERTAIN" || ctx.taskState?.lastReferenceLookup?.candidates.length
    || semantic.reference.items.some(item => item.type !== "THICKNESS" && item.type !== "CONSTRUCTION_CODE")) return undefined;
  const session = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  if (session.projectId !== ctx.conversation.projectId) return undefined;
  const history = await readReferenceFactHistory(ctx.app, ctx.conversation.id);
  const focused = thermalQueryStateSchema.safeParse(currentConsultationField(history, ctx.conversation, "referenceReadQuery"));
  const previous = focused.success ? focused.data : currentConfirmedPageLookup(ctx.taskState?.confirmedPageLookup, ctx.conversation)?.requestQuery;
  if (!previous) return undefined;
  const facts = buildAllowedAnswerFacts(previous, []);
  if (!semantic.reference.items.length && !focused.success) {
    facts.canonicalAnswers = ["刚才展示了参考做法，你想先了解哪一条？可以说保温板厚度或构造编号，我接着核对它的参数。"];
    return { facts, candidates: [], sources: [], referencePages: [], needsClarification: true, readOnly: true as const };
  }
  const thicknesses = semantic.reference.items.flatMap(item => item.type === "THICKNESS" ? [item.value] : []);
  const codes = semantic.reference.items.flatMap(item => item.type === "CONSTRUCTION_CODE" ? [item.value] : []);
  if (thicknesses.length > 1 || codes.length > 1) return undefined;
  const query = { ...previous };
  if (thicknesses.length) { query.thicknessMm = thicknesses[0]; query.thicknessMin = undefined; query.thicknessMax = undefined; }
  if (codes.length) { query.schemeCode = codes[0]; query.schemeId = undefined; query.constructionCodes = undefined; }
  const result = await querySolutionCandidates({ ...ctx, onEvent: undefined }, query);
  const fresh = buildAllowedAnswerFacts(result.queryState, result.candidates, ctx.userMessage ?? "", result.matchedCount, { queryDiagnostics: result.queryDiagnostics });
  fresh.canonicalAnswers = [result.candidates.length === 1 ? `这条参考做法的参数是：\n${solutionSelectionSummary(result.candidates, semantic.referenceReadFields?.includes("layers") ?? false)}`
    : result.readOnlyReferences.answer ?? "这次仍有多条对应记录，请再说一下构造编号或基层，我帮你缩小范围。"];
  return { facts: fresh, candidates: result.candidates, sources: result.pages.sources, referencePages: result.readOnlyReferences.pages,
    needsClarification: false, readOnly: true as const, readQuery: result.candidates.length === 1 ? result.queryState : undefined };
}
