import { currentConfirmedPageLookup } from "./confirmed-page-lookup-state.js";
import { readReferenceFactHistory } from "./reference-fact-history.js";
import { readConsumableReferencePages, referencePageLocators, restoreReferencePageMatches, toReferencePageBlock } from "./ai-reference-pages.service.js";
import { assertSolutionAccess } from "./solution-state.service.js";
import type { ReferenceReadContext } from "./reference-candidate-resolver.service.js";
import { constructionCodes } from "./reference-candidate-selection.js";
import { constructionLabelForRead } from "./confirmed-page-comparison.js";
import { referenceSourceNotices } from "./reference-source-notice.js";
import type { ReferencePageBlock } from "./reference-page.js";

/** 解释已展示资料为何不能采用。只读原消息、当前来源和Revision，不创建候选或放宽操作授权。 */
export async function explainReadOnlyReferenceAvailability(ctx: ReferenceReadContext, purpose: "EXPLAIN" | "REPORT" = "EXPLAIN") {
  const semantic = ctx.domainDecision?.semantic;
  const operation = semantic?.intent === "SOLUTION_ACTION" || semantic?.intent === "REPORT_REQUEST";
  if (!operation || semantic.relation !== "CONTINUE" && !(purpose === "REPORT" && semantic.reportSource?.kind === "LAST_READ"
      && semantic.relation !== "SWITCH_TOPIC" && semantic.relation !== "CANCEL")
    || semantic.reference.scope === "CURRENT_SELECTED" || semantic.reference.scope === "CURRENT_CONFIRMED"
    || semantic.reference.revision != null || ctx.candidateQueryRevision != null || ctx.user.id !== ctx.conversation.userId
    || ctx.taskState?.lastReferenceLookup?.candidates.length) return undefined;
  const lookup = currentConfirmedPageLookup(ctx.taskState?.confirmedPageLookup, ctx.conversation);
  if (ctx.taskState?.confirmedPageLookup && !lookup) return undefined;
  // 时间指代不明时只解释最近一次有精确消息绑定的读取，不认定用户选中了它。
  // 正式选择仍由原动作校验拒绝；不能借此恢复旧历史或解析候选身份。
  const uncertain = semantic.referenceTime === "UNCERTAIN" || semantic.referenceTime === "EARLIER";
  // 报告会冻结具体资料，时间指代不明时不能沿用仅供解释的最近资料。
  if (purpose === "REPORT" && uncertain) return undefined;
  if (uncertain && (!lookup?.sourceMessageId || semantic.reference.items.length)) return undefined;
  if (lookup && (!lookup.query.documentIds?.length || !lookup.query.knowledgeVersionIds?.length)) return undefined;
  const items = semantic.reference.items;
  if (items.some(item => item.type !== "THICKNESS" && item.type !== "CONSTRUCTION_CODE")
    || items.filter(item => item.type === "THICKNESS").length > 1 || items.filter(item => item.type === "CONSTRUCTION_CODE").length > 1) return undefined;
  const session = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  if (session.projectId !== ctx.conversation.projectId) return undefined;
  const history = await readReferenceFactHistory(ctx.app, ctx.conversation.id);
  const sameScope = (row: typeof history[number]) => {
    const scope = (row.metadata as { queryScope?: typeof ctx.conversation })?.queryScope;
    const age = Date.now() - row.createdAt.getTime();
    return age >= 0 && age <= 24 * 3600_000 && scope?.id === ctx.conversation.id && scope.userId === ctx.user.id
      && scope.projectId === session.projectId && scope.clientApp === ctx.conversation.clientApp;
  };
  const repeatFailure = (row: typeof history[number]) => {
    const metadata = row.metadata as { readOnlyReferenceSourceMessageId?: string; backendDecision?: { relation?: string; domainIntent?: string;
      requestedEffect?: string; solutionStateMutated?: boolean; reportQueued?: boolean; semanticReference?: { scope?: string; revision?: number | null } } };
    const decision = metadata?.backendDecision;
    return !!metadata?.readOnlyReferenceSourceMessageId || decision?.relation === "CONTINUE"
      && (decision.domainIntent === "SOLUTION_ACTION" || decision.domainIntent === "CLARIFY" || decision.domainIntent === "REPORT_REQUEST")
      && (decision.requestedEffect === "STATE_MUTATION" || decision.requestedEffect === "REPORT_GENERATION")
      && decision.solutionStateMutated === false && decision.reportQueued === false
      && decision.semanticReference?.scope === "LAST_VISIBLE_CANDIDATES" && decision.semanticReference.revision == null;
  };
  const index = lookup?.sourceMessageId ? history.findIndex(row => row.id === lookup.sourceMessageId)
    : history.findIndex(row => referencePageLocators(row.metadata).length > 0);
  if (index < 0) return undefined;
  // 兼容旧会话只能跨越无副作用的同范围采用失败；不越过换话题、普通澄清或新读取。
  if (!history.slice(0, index).every(row => sameScope(row) && repeatFailure(row)
    && (!lookup?.sourceMessageId || !(row.metadata as { readOnlyReferenceSourceMessageId?: string }).readOnlyReferenceSourceMessageId
      || (row.metadata as { readOnlyReferenceSourceMessageId?: string }).readOnlyReferenceSourceMessageId === lookup.sourceMessageId))) return undefined;
  const message = history[index];
  if (!message || !sameScope(message)) return undefined;
  const locators = referencePageLocators(message.metadata);
  if (!locators.length || lookup && locators.some(locator => !lookup.query.documentIds!.includes(locator.documentId)
    || !lookup.query.knowledgeVersionIds!.includes(String(locator.item.versionId)))) return undefined;
  const rows = await readConsumableReferencePages(ctx.app, locators.map(locator => locator.pageId), session.projectId);
  const pages: ReferencePageBlock[] = [];
  for (const locator of locators) {
    const row = rows.find(row => row.page.id === locator.pageId && row.document.id === locator.documentId);
    if (!row) return undefined;
    const restored = restoreReferencePageMatches(await toReferencePageBlock(ctx.app, row), locator.item);
    if (!restored?.renderModel || !Array.isArray(locator.item.matches) || restored.matches.length !== locator.item.matches.length) return undefined;
    restored.matches = restored.matches.filter(match => {
      const construction = restored.renderModel!.constructions.find(c => c.constructionId === match.constructionId);
      const option = construction?.options.find(o => o.optionId === match.optionId);
      return option && items.every(item => item.type === "THICKNESS" ? option.thicknessMm === item.value
        : item.type === "CONSTRUCTION_CODE" && constructionCodes(construction?.constructionCode ?? "").includes(String(item.value)));
    });
    if (restored.matches.length) pages.push(restored);
  }
  const readRecords = pages.flatMap(page => page.matches.flatMap(match => {
    const construction = page.renderModel!.constructions.find(c => c.constructionId === match.constructionId);
    const option = construction?.options.find(o => o.optionId === match.optionId);
    return construction && option ? [{ construction, option,
      identity: JSON.stringify([page.page.pageId, page.renderModel!.confirmedRevision, match.constructionId, match.optionId]) }] : [];
  }));
  // 一个档位可因多个字段高亮而重复引用；解释中的记录数按实际来源身份计数。
  const records = [...new Map(readRecords.map(record => [record.identity, record])).values()];
  if (!records.length) return undefined;
  if (purpose === "REPORT" && records.length !== 1) return undefined;
  const issues = referenceSourceNotices(pages);
  const record = records.length === 1 ? records[0]! : undefined;
  const subject = record ? `刚才看的${constructionLabelForRead(record.construction)}${record.option.thicknessMm == null ? "" : `（原表厚度${record.option.thicknessMm}mm）`}` : `刚才看的${records.length}条原表记录`;
  const answer = [`${uncertain ? "如果你指的是最近展示的资料，" : ""}${subject}可以继续查看，但目前不能直接定为正式方案或生成正式方案报告。`,
    ...(semantic.intent === "SOLUTION_ACTION" && !uncertain && record ? [
      `先按原表整理参考方案：基层${record.construction.baseMaterial ?? "原表未提供"}${record.construction.baseThicknessMm == null ? "" : ` ${record.construction.baseThicknessMm}mm`}；保温档厚${record.option.thicknessMm ?? "原表未提供"}mm；原表热阻R=${record.option.productThermalResistance ?? "未提供"}、总热阻R₀=${record.option.totalThermalResistance ?? "未提供"} (m²·K)/W；K=${record.option.kValue ?? "未提供"} W/(m²·K)。本次仅整理原表，没有重新计算。`
    ] : []),
    ...issues,
    issues.length ? "这些数值会影响方案是否可靠。我会保留原表，不替你猜哪一处正确。"
      : "这份资料还缺少用于正式选用的完整产品规格和构造依据。",
    "可以先按这条资料整理参考方案或参考PDF，把具体问题一并说明；也可以继续找资料完整的做法。你已经说明的使用位置不用重复。"].join("\n\n");
  return { answer, sourceMessageId: message.id, pageIds: pages.map(page => page.page.pageId),
    validationCode: "READ_ONLY_REFERENCE_REVALIDATED" as const, lookup, pages };
}
