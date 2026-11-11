import { isDeepStrictEqual } from "node:util";
import { assertSolutionAccess } from "./solution-state.service.js";
import { readReferenceFactHistory } from "./reference-fact-history.js";
import { explainReadOnlyReferenceAvailability } from "./read-only-reference-availability.service.js";
import { resolveCandidateReference, type ReferenceReadContext } from "./reference-candidate-resolver.service.js";
import { searchProductCatalog } from "./product-read.service.js";
import { readProductKnowledgeItems, type ProductKnowledgeSource } from "./product-knowledge-facts.js";
import { buildProductAnswerFacts, type ProductAnswerFacts } from "./product-answer.js";
import { referenceSourceNotices } from "./reference-source-notice.js";
import { customerCandidateName, customerEntityText } from "../../shared/customer-display.js";
import { explainCandidateAvailability } from "./candidate-availability.service.js";
import { hasVerbatimEvidence } from "./ai-domain-policy.js";
import { currentConfirmedPageLookup } from "./confirmed-page-lookup-state.js";
import { referenceDataConflictsSchema, type ReferenceDataConflict } from "../../shared/reference-data-conflict.js";
import { querySolutionCandidates } from "./solution-candidate-query.service.js";
import type { ReferenceSchemeDocument } from "../reports/reference-scheme-document.js";
import type { ReferencePageBlock } from "./reference-page.js";
import type { ReferenceLookupCandidate } from "./conversation-task.js";

type Section = ReferenceSchemeDocument["sections"][number];
const cell = (value: unknown) => value == null ? "原资料未提供" : String(value);
const sourceLabel = (source: { title: string; pageLabel?: string | null }) => `《${source.title}》${source.pageLabel ? `第${source.pageLabel}页` : "（未标印刷页码）"}`;
const sourceIdentity = (source: ProductKnowledgeSource) => [source.documentId, source.versionId, source.pageId, source.revision, source.constructionId, source.layerId];
function conflictSource(conflict: ReferenceDataConflict, label: string, sourceMessageId: string, provenance: Record<string, unknown>) {
  const unit = conflict.field === "THICKNESS" ? "mm" : conflict.field === "K" ? "W/(m²·K)" : "m²·K/W";
  return { sourceMessageId, sections: [{ heading: conflict.displayName ?? label,
    paragraphs: ["本报告整理的是本轮查询中唯一对应的差异记录。以下两处资料记录不一致，均按原值保留；没有据此选择正式规格、重算或确认方案。"],
    table: { headers: ["核对项目", "资料原值", "来源"], rows: conflict.observations.map(o =>
      [o.label, `${o.value} ${unit}`, [o.source.title, o.source.location, o.source.version == null ? null : `版本${o.source.version}`].filter(Boolean).join("，")]) } }],
    issues: ["这两处参数需要资料负责人核对。本报告先用于沟通，不将其中一个数值当作正式工程参数。"],
    provenance: { ...provenance, conflict } };
}

export function referencePageSections(pages: ReferencePageBlock[]): Section[] {
  return pages.flatMap(page => page.renderModel!.constructions.flatMap(construction => {
    const ids = new Set(page.matches.filter(m => m.constructionId === construction.constructionId).map(m => m.optionId));
    const options = construction.options.filter(option => ids.has(option.optionId));
    if (!options.length) return [];
    // 旧原表热阻归属有疑点时保留中性列名，不升级成产品整体热阻。
    return [{ heading: construction.constructionCode ?? construction.systemName ?? "原表参考做法",
      paragraphs: [`来源：${sourceLabel({ title: page.page.documentTitle, pageLabel: page.page.pageLabel })}。数值为原表记录，本次未重新计算。`,
        `基层：${cell(construction.baseMaterial)}；基层厚度：${cell(construction.baseThicknessMm)} mm。`],
      table: { headers: ["保温档厚 mm", "原表热阻 R (m²·K)/W", "原表总热阻 R₀ (m²·K)/W", "传热系数 K W/(m²·K)"],
        rows: options.map(o => [cell(o.thicknessMm), cell(o.productThermalResistance), cell(o.totalThermalResistance), cell(o.kValue)]) } },
      { heading: "原表材料层", paragraphs: ["各层参数按原表保留，空缺处不推算；可变保温层厚度见上表档位。"],
        table: { headers: ["材料层", "厚度 mm", "导热系数 λ W/(m·K)", "修正系数 α"],
          rows: construction.layers.map(layer => [layer.name, cell(layer.thicknessMm), cell(layer.lambda), cell(layer.alpha)]) } }];
  }));
}

function candidateSections(candidates: ReferenceLookupCandidate[]): Section[] {
  return candidates.map(candidate => ({ heading: customerCandidateName(candidate),
    paragraphs: [candidate.sourceType === "CALCULATED" ? "以下为此前确定性计算的结果，本次整理报告没有重新计算。" : "以下为已发布参考数据，本次整理报告没有重新计算。",
      customerEntityText(`来源：${candidate.evidenceSource ?? "已发布参考资料"}；${candidate.evidenceRef ?? candidate.sourcePageLabel ?? "未关联原图"}。`, [candidate])],
    table: { headers: ["基层 / 厚度 mm", "保温厚度 mm", "热阻 R（来源口径）(m²·K)/W", "总热阻 R₀ (m²·K)/W", "K W/(m²·K)"],
      rows: [[`${cell(candidate.substrateMaterial)} / ${cell(candidate.substrateThickness)}`, cell(candidate.thicknessMm), cell(candidate.productThermalResistance), cell(candidate.totalThermalResistance), cell(candidate.kValue)]] } }));
}

function productSections(facts: ProductAnswerFacts): Section[] {
  const sections: Section[] = facts.products.map(product => ({ heading: product.name, paragraphs: [product.summary ?? "现有目录尚未提供完整产品介绍正文。", "来源：正式产品目录。以下为目录产品当量参数，不代表某一完整墙体或屋面的计算结果。"],
    table: { headers: ["参数", "目录值"], rows: [["已登记厚度 mm", product.thicknessOptionsMm.length ? product.thicknessOptionsMm.join("、") : "未提供"],
      ["导热系数 λ W/(m·K)", cell(product.thermalConductivity)], ["修正系数 α", cell(product.correctionFactor)]] } }));
  const labels = { LAMBDA: "材料层导热系数 λ", CORRECTION: "材料层修正系数 α", THICKNESS: "原表保温档厚" };
  for (const item of facts.knowledgeItems ?? []) sections.push({ heading: item.name,
    paragraphs: ["以下为知识库原表中的材料层参数和厚度档位，不等同于已经确认的供货规格或完整构造方案。"],
    table: { headers: ["参数", "数值", "单位", "来源"], rows: item.attributes.map(attribute => [labels[attribute.key], cell(attribute.value), attribute.unit, sourceLabel(attribute.source)]) } });
  return sections;
}

/** 只取紧邻的真实读取；不能从聊天文本或模型Tool参数猜工程事实。 */
export async function loadReferenceSchemeSource(ctx: ReferenceReadContext) {
  const semantic = ctx.domainDecision?.semantic;
  if (!semantic || semantic.relation !== "CONTINUE" && !(semantic.reportSource && semantic.relation !== "SWITCH_TOPIC" && semantic.relation !== "CANCEL")
    || semantic.referenceTime === "EARLIER"
    || semantic.referenceTime === "UNCERTAIN" && semantic.reportSource?.kind !== "SOURCE_CONFLICT"
    || semantic.reference.scope === "CURRENT_CONFIRMED") return undefined;
  if (semantic.reportSource && !hasVerbatimEvidence(ctx.userMessage ?? "", semantic.reportSource.evidence)) return undefined;
  const session = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  if (session.projectId !== ctx.conversation.projectId) return undefined;
  let history = await readReferenceFactHistory(ctx.app, ctx.conversation.id);
  const plan = history[0]?.metadata as { referencePlanSourceMessageId?: string; queryScope?: typeof ctx.conversation;
    backendDecision?: { domainIntent?: string; solutionStateMutated?: boolean; reportQueued?: boolean } } | undefined;
  if (plan?.referencePlanSourceMessageId) {
    const previous = history[0]!, age = Date.now() - previous.createdAt.getTime(), scope = plan.queryScope;
    if (scope?.id !== session.id || scope.userId !== ctx.user.id || scope.projectId !== session.projectId || scope.clientApp !== session.clientApp
      || !(age >= 0 && age <= 24 * 3600_000) || plan.backendDecision?.domainIntent !== "SOLUTION_ACTION"
      || plan.backendDecision.solutionStateMutated !== false || plan.backendDecision.reportQueued !== false
      || history[1]?.id !== plan.referencePlanSourceMessageId) return undefined;
    history = history.slice(1);
  }
  const latest = history[0]?.metadata as { backendDecision?: { domainIntent?: string; candidateIdList?: string[] } } | undefined;
  if (semantic.reportSource?.kind === "SOURCE_CONFLICT" && ctx.taskState?.referenceReportReadContext) {
    const scope = currentConfirmedPageLookup(ctx.taskState.referenceReportReadContext, ctx.conversation);
    if (!scope?.sourceMessageId || scope.query.unresolved?.length) return undefined;
    const index = history.findIndex(row => row.id === scope.sourceMessageId);
    if (index < 0) return undefined;
    // 只能跨越明确承接同一读取的生成/采用尝试；新问题、其他读取及过期上下文均不能越过。
    for (const row of history.slice(0, index + 1)) {
      const metadata = row.metadata as { queryScope?: typeof ctx.conversation; referenceReportReadContext?: unknown; backendDecision?: { domainIntent?: string } };
      const bound = currentConfirmedPageLookup(metadata.referenceReportReadContext, ctx.conversation);
      const age = Date.now() - row.createdAt.getTime();
      if (!bound || bound.sourceMessageId !== scope.sourceMessageId || !isDeepStrictEqual(bound.query, scope.query)
        || metadata.queryScope?.id !== session.id || metadata.queryScope.userId !== ctx.user.id
        || metadata.queryScope.clientApp !== session.clientApp || metadata.queryScope.projectId !== session.projectId
        || !(age >= 0 && age <= 24 * 3600_000)) return undefined;
    }
    const origin = history[index]!, metadata = origin.metadata as { backendDecision?: { domainIntent?: string; referenceQueryDiagnostics?: { dataConflicts?: unknown } } };
    if (metadata.backendDecision?.domainIntent !== "REFERENCE_QUERY" && metadata.backendDecision?.domainIntent !== "REFERENCE_REFINE") return undefined;
    const before = referenceDataConflictsSchema.safeParse(metadata.backendDecision.referenceQueryDiagnostics?.dataConflicts);
    if (!before.success || !before.data.length) return undefined;
    const current = await querySolutionCandidates(ctx, scope.query);
    const fresh = referenceDataConflictsSchema.safeParse(current.queryDiagnostics.dataConflicts);
    if (!fresh.success || fresh.data.length !== before.data.length || fresh.data.some(c => !before.data.some(old => isDeepStrictEqual(c, old)))) return undefined;
    const selected = fresh.data.filter(conflict => semantic.reference.items.every(item => item.type === "THICKNESS"
      ? conflict.observations[0]?.value === item.value
      : item.type === "CANDIDATE_LABEL" && (conflict.displayName === item.value || conflict.subject === item.value)));
    if (selected.length !== 1) return undefined;
    return conflictSource(selected[0]!, selected[0]!.displayName ?? "差异资料", origin.id,
      { sourceBinding: "CURRENT_QUERY_UNIQUE_CONFLICT", readContext: scope });
  }
  const readOnly = semantic.reportSource?.kind === "SOURCE_CONFLICT" ? undefined : await explainReadOnlyReferenceAvailability(ctx, "REPORT");
  if (readOnly) {
    const sections = referencePageSections(readOnly.pages);
    if (!sections.length || sections.reduce((n, s) => n + (s.table?.rows.length ?? 0), 0) > 200) return undefined;
    return { sourceMessageId: readOnly.sourceMessageId, sections, issues: referenceSourceNotices(readOnly.pages),
      provenance: { referencePages: readOnly.pages.map(page => ({ ...page, page: { ...page.page, imageUrl: "" } })) } };
  }
  // 正式映射冲突也可整理其实际差异证据，但不能借此恢复成可选Candidate。
  if (ctx.taskState?.lastReferenceLookup?.candidateQueryRevision && !["PRODUCT_DISCOVERY", "PRODUCT_DETAIL"].includes(latest?.backendDecision?.domainIntent ?? "")) {
    const available = await explainCandidateAvailability(ctx, "READ");
    const refs = available?.readOnlyCatalog.references.filter(ref => semantic.reference.items.every(item =>
      item.type === "THICKNESS" ? ref.thicknessMm === item.value
        : item.type === "CANDIDATE_LABEL" && ref.label === item.value && (item.thicknessMm == null || ref.thicknessMm === item.thicknessMm)));
    if (refs?.length === 1 && (semantic.reference.items.length || semantic.reportSource?.kind === "SOURCE_CONFLICT" || !ctx.taskState.lastReferenceLookup.candidates.length)) {
      const ref = refs[0]!;
      return conflictSource(ref.conflict, ref.label, available!.sourceMessageId,
        { sourceBinding: "CURRENT_QUERY_UNIQUE_CONFLICT", queryRevision: available!.queryRevision, fingerprint: ref.fingerprint });
    }
  }
  if (ctx.taskState?.lastReferenceLookup?.candidates.length && latest?.backendDecision?.candidateIdList?.length
    && !["PRODUCT_DISCOVERY", "PRODUCT_DETAIL"].includes(latest.backendDecision.domainIntent ?? "")) {
    const resolved = await resolveCandidateReference(ctx);
    if (resolved.reason || !resolved.candidates.length || resolved.candidates.length > 12) return undefined;
    return { sourceMessageId: history[0]?.id ?? "", sections: candidateSections(resolved.candidates),
      issues: ["这些参考做法尚未完成本次项目的正式方案确认；原表选用和计算结果均不代表地区达标结论。", ...referenceSourceNotices(resolved.pages)],
      provenance: { candidates: resolved.candidates, queryRevision: ctx.taskState.lastReferenceLookup.candidateQueryRevision } };
  }
  const row = history[0];
  const meta = row?.metadata as { queryScope?: typeof ctx.conversation; backendDecision?: { domainIntent?: string; productAnswerFacts?: ProductAnswerFacts; productQueryDiagnostics?: { reason?: string } } } | undefined;
  const scope = meta?.queryScope, age = row ? Date.now() - row.createdAt.getTime() : NaN;
  const old = meta?.backendDecision?.productAnswerFacts;
  if (!row || scope?.id !== session.id || scope.userId !== ctx.user.id || scope.clientApp !== session.clientApp || scope.projectId !== session.projectId
    || !(age >= 0 && age <= 24 * 3600_000) || !["PRODUCT_DISCOVERY", "PRODUCT_DETAIL"].includes(meta?.backendDecision?.domainIntent ?? "")
    || meta?.backendDecision?.productQueryDiagnostics?.reason !== "CATALOG_MATCH" || !old || (!old.products.length && !old.knowledgeItems?.length)
    || semantic.reference.items.length) return undefined;
  // 产品读取合同中的ID由Backend已读事实提供；新用户消息不能提供或替换这些ID。
  const current = old.products.length ? buildProductAnswerFacts({ ...await searchProductCatalog(ctx, { productIds: old.products.map(p => p.id) }), decision: undefined }) : undefined;
  if (old.products.some(product => {
    const fresh = current?.products.find(p => p.id === product.id);
    return !fresh || fresh.name !== product.name || fresh.summary !== product.summary
      || product.thermalConductivity != null && product.thermalConductivity !== fresh.thermalConductivity
      || product.correctionFactor != null && product.correctionFactor !== fresh.correctionFactor
      || product.thicknessOptionsMm.some(n => !fresh.thicknessOptionsMm.includes(n))
      || product.specifications.some(spec => !fresh.specifications.some(s => isDeepStrictEqual(s, spec)));
  })) return undefined;
  const currentKnowledge = old.knowledgeItems?.length ? await readProductKnowledgeItems(ctx) : [];
  for (const item of old.knowledgeItems ?? []) {
    for (const source of item.sources) if (!currentKnowledge.some(fresh => fresh.name === item.name
      && fresh.sources.some(s => isDeepStrictEqual(sourceIdentity(s), sourceIdentity(source))))) return undefined;
    for (const attribute of item.attributes) if (!currentKnowledge.some(fresh => fresh.name === item.name && fresh.attributes.some(a => a.key === attribute.key
      && a.value === attribute.value && a.unit === attribute.unit && a.scope === attribute.scope && isDeepStrictEqual(sourceIdentity(a.source), sourceIdentity(attribute.source))))) return undefined;
  }
  const sections = productSections(old);
  if (sections.reduce((n, s) => n + (s.table?.rows.length ?? 0), 0) > 200) return undefined;
  return { sourceMessageId: row.id, sections, issues: [...new Set(["现有资料只支持产品参数介绍，尚未补全项目实际构造和正式验算条件。",
    ...(old.knowledgeItems ?? []).flatMap(item => item.sources.flatMap(source => source.issues ?? []))])], provenance: { productFacts: old } };
}

/** 文字参考方案只读，不把采用请求升级成正式选择或PDF授权。 */
export async function prepareReferenceSchemeAnswer(ctx: ReferenceReadContext) {
  const decision = ctx.domainDecision, semantic = decision?.semantic, effect = semantic?.effectRequest;
  if (decision?.intent !== "SOLUTION_ACTION" || decision.mutation !== "SOLUTION" || semantic?.intent !== "SOLUTION_ACTION" || semantic.requestedEffect !== "STATE_MUTATION" || semantic.confidence < .9
    || semantic.unresolved || semantic.ambiguity.length || !["SELECT", "ADD", "SET_FINAL", "START_NEW"].includes(semantic.solutionOperation ?? "")
    || effect?.direct !== true || effect.polarity !== "AFFIRMATIVE" || effect.speechAct !== "REQUEST" || effect.evidence !== ctx.userMessage) return undefined;
  const source = await loadReferenceSchemeSource(ctx);
  if (!source) return undefined;
  const escape = (value: string) => value.replaceAll("|", "／").replaceAll("\n", " ");
  const details = source.sections.map(section => `**${section.heading}**\n${section.paragraphs.join("\n")}\n${section.table
    ? `| ${section.table.headers.map(escape).join(" | ")} |\n| ${section.table.headers.map(() => "---").join(" | ")} |\n${section.table.rows.map(row => `| ${row.map(escape).join(" | ")} |`).join("\n")}` : ""}`).join("\n\n");
  return { sourceMessageId: source.sourceMessageId,
    answer: `我先按刚才查到的资料整理成参考方案，供你沟通和核对；目前没有把它确认为正式方案。\n\n${details}\n\n${source.issues.join("\n")}\n\n需要的话，可以继续把这份参考方案做成PDF，原值、来源和这些问题都会保留。` };
}
