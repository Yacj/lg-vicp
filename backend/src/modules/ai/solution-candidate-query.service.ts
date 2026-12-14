import { and, eq, inArray } from "drizzle-orm";
import { catalogProducts, constructionSchemes } from "../../db/schema.js";
import { queryThermalCandidates } from "../thermal/thermal-candidate.service.js";
import { resolveMinThicknessBySystem, resolveMinThickness } from "../construction/thickness-rule.service.js";
import { loadActiveTask } from "../selection/selection-task.service.js";
import { keepThinnestCompliant, layeredFallbackNote, meetsTargetK } from "../selection/selection-recommendation.js";
import { describeThicknessBound, meetsThicknessBound, type ParsedThicknessBound } from "../selection/selection-thickness-parse.js";
import { plateThicknessFor } from "../../shared/insulation-plate.js";
import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";
import { rankByPreferences, traceQueryState, validateCandidateAgainstQueryState, type ThermalQueryState } from "../thermal/thermal-query-state.js";
import { compactCandidateResult } from "./tools/thermal-lookup.js";
import type { SolutionContext } from "./solution-state.service.js";
import { emitReferencePages } from "./tools/thermal-calculate.tool.js";
import { loadPublishedKnowledgeReferences } from "./ai-reference-pages.service.js";
import { diagnoseReferenceQuery, withoutReferenceMetrics } from "../thermal/reference-query-diagnostics.js";
import { renderReferenceQueryResponse } from "../thermal/reference-query-response.js";
import { detectReferenceSourceConflicts, renderSourceConflict, renderReferenceCandidate } from "./thermal-answer-validation.js";
import { sameReferenceConstruction } from "./reference-source-identity.js";
import { formatConfirmedLookupAnswer, type KnowledgeTestReferenceContext } from "../knowledge/knowledge-test-reference.js";
import type { ReferenceLookupCandidate } from "./conversation-task.js";
import { storeReferencePageBlocks, type ReferencePageBlock } from "./reference-page.js";
import type { ToolRuntimeContext } from "./tools/tool-runtime.js";
import { confirmedFactExtremum } from "../knowledge/confirmed-page-facts.js";
import { hasPublishedReferenceSource } from "./published-reference-source.js";
import { referenceSolutionCandidate, type SolutionCandidateSnapshot } from "./solution-workflow.js";
import { readPublishedConstructionLayers } from "./published-construction-layers.js";
import { renderReferenceDataConflict, specThicknessConflict, type ReferenceDataConflict } from "../../shared/reference-data-conflict.js";

import { DEFAULT_SOLUTION_QUERY_POLICY, type SolutionCandidateQueryPolicy } from "./solution-candidate-query-policy.js";
export { DEFAULT_SOLUTION_QUERY_POLICY } from "./solution-candidate-query-policy.js";
/** 内部覆写必须写明业务用途，不能让不同入口静默改变默认口径。 */
export type SolutionQueryOverride = { reason: string; policy: Partial<Pick<SolutionCandidateQueryPolicy, "neighborTolerance" | "maxCandidates" | "nearbyLimit" | "identityLimit">> };

async function querySelectionAwareCandidates(
  ctx: SolutionContext,
  query: ThermalQueryState,
  neighborTolerance: number
) {
  const queryWithoutPlace = { ...query };
  delete queryWithoutPlace.regionCode;
  delete queryWithoutPlace.buildingType;
  const base = {
    ...queryWithoutPlace,
    intent: "REFERENCE_LOOKUP" as const,
    targetResistance: query.targetR,
    neighborTolerance,
    projectId: ctx.conversation.projectId ?? undefined
  };
  const run = (scope: { calculationMode?: "EQUIVALENT" | "LAYERED"; systemIds?: string[] } = {}) => queryThermalCandidates(ctx.app, ctx.request, ctx.user, {
    ...base,
    ...(scope.systemIds?.length ? { systemIds: scope.systemIds } : {}),
    ...(scope.calculationMode ? { calculationMode: scope.calculationMode } : {})
  });
  const context = await selectionContextForRecommendation(ctx);
  if (!context) return queryThermalCandidates(ctx.app, ctx.request, ctx.user, base);
  const merged: CandidateResult[] = [];
  const notes: string[] = ["推荐按您选的体系和传热系数来查，不会拿其他体系的档位来顶。"];
  let outcome!: Awaited<ReturnType<typeof run>>;
  for (const part of context.parts) {
    if (!part.systemScope?.length) {
      notes.push("这一部位还没有选定体系，不会拿其他体系的传热系数来顶。");
      continue;
    }
    const requested = part.calculationMode === "EQUIVALENT" || part.calculationMode === "LAYERED" ? part.calculationMode : undefined;
    let current = await run({ calculationMode: requested, systemIds: part.systemScope });
    let mode = requested ?? null;
    if (requested === "LAYERED" && (current.candidates.length ?? 0) === 0) {
      /**
       * 客户 2026-11-29 定：该体系图集没有分层厚度时**不拿当量档顶替**。
       * 以前这里会回退查当量，于是「金属面/预制夹心 + 分层」也能返回一串档位，
       * 客户看到 15mm、25mm 以为是真空板厚度，实际是当量口径的板厚，口径完全错了。
       * 现在保持空候选并留下说明，由对话层明确告知「这套体系没有分层厚度」。
       */
      notes.push(layeredFallbackNote);
    }
    // 按系统分别取最低厚度：同部位多体系时各自下限不同，不能共用一个值
    let minBySystem = new Map<string, number>();
    if ((part.applicationPart === "EXTERNAL_WALL" || part.applicationPart === "ROOF") && mode) {
      minBySystem = await resolveMinThicknessBySystem(ctx.app.db, part.systemScope, part.applicationPart, mode);
    }
    const allowed = new Set(part.systemScope);
    const productIds = [...new Set(current.candidates.flatMap(item => item.catalogProductId ? [item.catalogProductId] : []))];
    const productRows = productIds.length
      ? await ctx.app.db.select({
        id: catalogProducts.id,
        thicknessOptionsMm: catalogProducts.thicknessOptionsMm,
        thermalConductivity: catalogProducts.thermalConductivity
      }).from(catalogProducts).where(inArray(catalogProducts.id, productIds))
      : [];
    const products = new Map(productRows.map(item => [item.id, {
      thicknessOptionsMm: item.thicknessOptionsMm ?? [],
      thermalConductivity: item.thermalConductivity
    }]));
    const partRows = current.candidates.filter(item => allowed.has(item.system.id)
      && (!part.applicationPart || item.system.applicationPart === part.applicationPart || item.system.applicationPart == null));
    /**
     * 客户标准表为每套体系指定了默认构造（I型薄抹灰 → 外墙A1-1 等）。
     * 这里把 is_default 的构造传下去，让推荐优先用它，而不是自己挑「最不利」的那个。
     */
    const defaultSchemeBySystem = new Map<string, string>();
    try {
      const rows = await ctx.app.db.select({ systemId: constructionSchemes.systemId, id: constructionSchemes.id })
        .from(constructionSchemes)
        .where(and(inArray(constructionSchemes.systemId, part.systemScope), eq(constructionSchemes.isDefault, true)));
      for (const row of rows) if (row.systemId && !defaultSchemeBySystem.has(row.systemId)) defaultSchemeBySystem.set(row.systemId, row.id);
    }
    catch { /* 查不到就退回原逻辑 */ }
    /**
     * 客户自提的厚度约束（「保温层厚度要大于 80mm」）与 K 并列，两个都要满足。
     * 以前只有 K 一个条件，于是 K 达标但厚度不达标的档位照样被推荐。
     */
    const customerThickness: ParsedThicknessBound | null =
      part.minThicknessMm != null || part.maxThicknessMm != null
        ? {
          minMm: part.minThicknessMm ?? null,
          minExclusive: Boolean(part.minThicknessExclusive),
          maxMm: part.maxThicknessMm ?? null,
          maxExclusive: Boolean(part.maxThicknessExclusive)
        }
        : null;
    const kept = keepThinnestCompliant(partRows, {
      targetK: Number(part.targetK),
      comparator: part.targetKComparator === "LT" ? "LT" : "LTE",
      minThicknessBySystem: minBySystem,
      customerThickness,
      mode: (mode ?? requested ?? undefined) as "EQUIVALENT" | "LAYERED" | undefined,
      defaultSchemeBySystem,
      products
    });
    merged.push(...kept);
    /**
     * 无解时要说清是「K 达不到」还是「厚度达不到」。
     * 不说清楚，客户只会看到「没有符合条件的档位」，然后反复重说同一句要求。
     */
    if (kept.length === 0 && customerThickness && partRows.length > 0) {
      const kEligible = partRows.filter(row => meetsTargetK(
        row.result.kValue, Number(part.targetK), part.targetKComparator === "LT" ? "LT" : "LTE"
      ));
      if (kEligible.length > 0) {
        /**
         * 提示里的厚度必须与客户核对的**同一个口径**：当量报保温板成品厚度，分层报真空板厚度。
         * 以前一律报芯材，于是「要求 >50mm」会得到「最厚只有 50mm」的荒唐结论（实际板厚 75mm）。
         */
        const effectiveMode = (mode ?? requested) as "EQUIVALENT" | "LAYERED" | null | undefined;
        const mmOf = (row: (typeof kEligible)[number]) => effectiveMode === "EQUIVALENT"
          ? plateThicknessFor(String(row.system.name ?? ""), row.result.thicknessMm, effectiveMode).plateMm
          : row.result.thicknessMm;
        const maxThickness = Math.max(...kEligible.map(mmOf));
        const minThickness = Math.min(...kEligible.map(mmOf));
        const stillThick = kEligible.filter(row => meetsThicknessBound(mmOf(row), customerThickness));
        notes.push(stillThick.length
          ? `按你要求的${describeThicknessBound(customerThickness)}，有几档满足但需要复核构造编号。`
          : `按你要求的${describeThicknessBound(customerThickness)}，这套体系没有档位能满足：`
            + `在 K 达标的档位里，保温层厚度只有 ${minThickness}–${maxThickness}mm。`
            + "要更厚的构造，需要换体系或按非标规格确认，不能靠加厚现有档位硬凑。");
      }
    }
    outcome = current;
  }
  if (!outcome) return { ...(await queryThermalCandidates(ctx.app, ctx.request, ctx.user, base)), candidates: [], notes };
  return { ...outcome, candidates: merged, notes: [...(outcome.notes ?? []), ...notes] };
}


function fairSliceBySystem<T extends { systemId?: string | null }>(rows: T[], limit: number): T[] {
  if (rows.length <= limit) return rows;
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = String(row.systemId ?? "");
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  if (!groups.size) return rows.slice(0, limit);
  const quota = Math.max(1, Math.floor(limit / groups.size));
  const picked = new Set<T>();
  for (const list of groups.values()) {
    for (const row of list.slice(0, quota)) picked.add(row);
  }
  for (const row of rows) {
    if (picked.size >= limit) break;
    picked.add(row);
  }
  return rows.filter(row => picked.has(row)).slice(0, limit);
}

async function selectionContextForRecommendation(ctx: SolutionContext) {
  if (typeof ctx.app?.db?.select !== "function" || !ctx.user?.id || !ctx.conversation?.id) return null;
  try {
    const active = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id);
    if (!active) return null;
    const parts = active.parts.filter(part => part.targetK != null && part.targetKSource != null);
    if (!parts.length) return null;
    return {
      regionCode: active.task.regionResolution === "RESOLVED" ? active.task.regionCode : null,
      buildingType: active.task.buildingType,
      parts
    };
  } catch {
    return null;
  }
}

/** Chat/REST/Agent/refine/refresh 共用。正式库读取、硬条件、偏好、排序、截断与说明候选只在这里处理。 */
export async function querySolutionCandidates(ctx: SolutionContext & Pick<ToolRuntimeContext, "onEvent">, query: ThermalQueryState, override?: SolutionQueryOverride) {
  const policy = { ...DEFAULT_SOLUTION_QUERY_POLICY, ...override?.policy };
  if (override && !override.reason.trim()) throw new Error("候选查询策略覆写必须说明业务用途");
  const outcome = query.unresolved?.length ? null : await querySelectionAwareCandidates(ctx, query, policy.neighborTolerance);
  const queryState = traceQueryState({ ...query, ...outcome?.queryState });
  const formal = rankByPreferences((outcome?.candidates ?? []).map(compactCandidateResult)
    .filter(candidate => validateCandidateAgainstQueryState(candidate, queryState).passed), queryState);
  // 已授权结构化查询完整读取两类来源；知识事实不伪造成可Confirm的正式候选。
  const knowledge = queryState.unresolved?.length ? undefined : await loadPublishedKnowledgeReferences(ctx.app, [], ctx.conversation.projectId,
    "", queryState, { completePublishedScope: true });
  const nearbyRaw = (outcome?.nearbyCandidates ?? []).map(compactCandidateResult);
  const nearbyCandidates = nearbyRaw.filter(candidate => !validateCandidateAgainstQueryState(candidate, queryState).passed).slice(0, policy.nearbyLimit);
  const identityMatchedButMetricFailed = (outcome?.identityMatchedButMetricFailed ?? []).map(compactCandidateResult).slice(0, policy.identityLimit);
  const pageContext = { app: ctx.app, conversation: ctx.conversation };
  // 来源校验必须先于展示截断，前12条失效不能遮住后续有效行，也不能把截断计作来源失败。
  const allPages = await emitReferencePages(pageContext, formal);
  const verifiedFormal = await Promise.all(allPages.candidates.map(async candidate => {
    const layers = await readPublishedConstructionLayers(ctx.app.db, candidate);
    return layers ? { ...candidate, layers } : candidate;
  }));
  /**
   * 截断候选时按体系保底：每个体系至少留一条（它自己最薄的那档）。
   * 直接 slice(0, N) 时，排序靠前的 I/II 型会把名额占满，
   * 客户点了 4 套体系却只看到 2 套，另外 2 套还被判「没有符合口径的档位」——
   * 其实它们有档位，只是排不进前 N 条。
   */
  /**
   * 双保险：每个体系只显示**一个**构造。
   * 上游已经按默认构造收敛过，但会话里如果残留了旧的选择（比如之前点过 A1-2），
   * 还是可能同时冒出两个构造，客户会以为是重复推荐。
   * 这里按出现顺序保留第一个，后面的同体系不同构造直接丢掉。
   */
  const seenSchemeBySystem = new Map<string, string>();
  const singleScheme = verifiedFormal.filter((candidate) => {
    const systemKey = String((candidate as { systemId?: string }).systemId ?? (candidate as { systemName?: string }).systemName ?? "");
    const schemeKey = String((candidate as { constructionCode?: string }).constructionCode ?? "");
    if (!systemKey) return true;
    const known = seenSchemeBySystem.get(systemKey);
    if (known == null) { seenSchemeBySystem.set(systemKey, schemeKey); return true; }
    return known === schemeKey;
  });
  const displayed = fairSliceBySystem(singleScheme, policy.maxCandidates);
  const displayIds = new Set(displayed.map(candidate => candidate.id));
  const blocks = (allPages.blocks ?? []).flatMap(block => {
    const matches = block.matches.filter(match => displayIds.has(match.candidateId ?? ""));
    return matches.length ? [{ ...block, matches, summary: matches[0]!.summary, highlights: matches[0]!.highlights }] : [];
  });
  const sources = blocks.map(block => ({ documentId: block.page.documentId, pageId: block.page.pageId, title: block.page.documentTitle,
    pageLabel: block.page.pageLabel, pageNumber: block.page.pageNumber, physicalPageNumber: block.page.physicalPageNumber }));
  const pages = { ...allPages, candidates: displayed, blocks, sources };
  if (blocks.length) { ctx.onEvent?.("reference_pages", { referencePages: blocks, stored: storeReferencePageBlocks(blocks) }); ctx.onEvent?.("sources", { sources }); }
  const nearbyPages = await emitReferencePages(pageContext, nearbyCandidates);
  const identityPages = await emitReferencePages(pageContext, identityMatchedButMetricFailed);
  const matchedCandidates = pages.candidates;
  const matchedCount = verifiedFormal.length;
  const knowledgeRecords = (knowledge?.allConfirmedFacts ?? []).map(fact => ({ ...fact.queryFacts,
    id: fact.option.optionId, optionId: fact.option.optionId, referenceKind: "KNOWLEDGE_PAGE", sourcePageId: fact.pageId,
    sourceDocumentId: fact.documentId, sourceVersionId: fact.versionId } as ReferenceLookupCandidate));
  const rawRecords = (outcome?.sourceRows ?? []).map(row => ({ ...row, referenceKind: "THERMAL_ROW",
    optionId: verifiedFormal.find(candidate => candidate.id === row.id)?.optionId } as ReferenceLookupCandidate));
  const identityQuery = withoutReferenceMetrics(queryState);
  const scopedFormal = rawRecords.filter(row => validateCandidateAgainstQueryState(row, identityQuery).passed);
  const scopedKnowledge = knowledgeRecords.filter(row => validateCandidateAgainstQueryState(row, identityQuery).passed);
  const sourceConflicts = detectReferenceSourceConflicts([...scopedFormal, ...scopedKnowledge]);
  const sourceAssociations = scopedFormal.flatMap(row => {
    const linked = scopedKnowledge.filter(page => sameReferenceConstruction(row, page));
    return linked.length === 1 ? [{ thermalRowId: row.id, pageId: linked[0]!.sourcePageId!, optionId: linked[0]!.optionId!,
      versionId: linked[0]!.sourceVersionId!, qualification: "READ_ONLY" as const }] : [];
  });
  const diagnostics = diagnoseReferenceQuery(queryState, [...(outcome?.sourceRows ?? []), ...(knowledge?.diagnosticRows ?? [])], "JOINT");
  if (outcome?.specThicknessMismatchRows?.length) diagnostics.specThicknessMismatches = outcome.specThicknessMismatchRows
    .map(({ rowThicknessMm, specCode, specThicknessMm }) => ({ rowThicknessMm, specCode, specThicknessMm }));
  const dataConflicts: ReferenceDataConflict[] = [
    ...(outcome?.specThicknessMismatchRows ?? []).map(specThicknessConflict),
    ...sourceConflicts.flatMap(conflict => conflict.observations ? [{ kind: "SOURCE_VALUE_MISMATCH" as const, usage: "READ_ONLY" as const,
      subject: `${conflict.identity}${conflict.thicknessMm == null ? "" : `（${conflict.thicknessMm}mm）`}`,
      field: conflict.metric, observations: conflict.observations }] : [])
  ];
  if (dataConflicts.length) diagnostics.dataConflicts = dataConflicts;
  if (knowledge?.queryDiagnostics?.issues.includes("METRIC_SCOPE_DIFFERENT") && diagnostics.missingMetrics.includes("PRODUCT_R")) diagnostics.issues.push("METRIC_SCOPE_DIFFERENT");
  const rejectedSourceCount = formal.length - verifiedFormal.length + (knowledge?.queryDiagnostics?.rejectedSourceCount ?? 0);
  if (rejectedSourceCount) { diagnostics.rejectedSourceCount = rejectedSourceCount; diagnostics.issues.push("SOURCE_NOT_VERIFIABLE"); }
  // 区分"档位身份未绑定"和"来源页不可读"：两者都不能成为候选，但客户需要不同的下一步。
  const pageRejections = allPages.rejected ?? [];
  const bindingGaps = pageRejections.filter(item => item.reason === "BINDING_MISSING_OPTION");
  const unreadableSources = pageRejections.filter(item => item.reason === "PAGE_NOT_READABLE");
  if (bindingGaps.length) {
    diagnostics.bindingGapCount = bindingGaps.length;
    diagnostics.bindingGapFields = [...new Set(bindingGaps.flatMap(item => item.missing))];
  }
  if (unreadableSources.length) diagnostics.unreadableSourceCount = unreadableSources.length;
  // 原始正式行必须先绑定有效来源才能参与命中；诊断值仍仅作解释。
  diagnostics.matchedCount = verifiedFormal.length + (knowledge?.confirmedFacts?.length ?? 0);
  if (!diagnostics.matchedCount && !diagnostics.issues.length) diagnostics.issues.push("SOURCE_NOT_VERIFIABLE");
  const linkedIds = new Set(sourceAssociations.filter(item => {
    const row = verifiedFormal.find(row => row.id === item.thermalRowId), page = knowledgeRecords.find(row => row.optionId === item.optionId);
    return row && page && (["kValue", "totalThermalResistance", "productThermalResistance"] as const)
      .every(field => row[field] == null && page[field] == null || row[field] != null && page[field] != null && Math.abs(row[field]! - page[field]!) <= .00005);
  })
    .map(item => item.optionId));
  const readOnlyIds = (knowledge?.citationOptionIds ?? []).filter(id => !linkedIds.has(id));
  const readOnlyMatched = (knowledge?.confirmedFacts ?? []).filter(fact => !linkedIds.has(fact.option.optionId));
  diagnostics.matchedCount = verifiedFormal.length + readOnlyMatched.length;
  const readOnlyAnswer = readOnlyMatched.length ? formatConfirmedLookupAnswer(knowledge?.pages ?? [], readOnlyIds, queryState.filters, {
    readOnlyPageFacts: true, totalMatched: readOnlyMatched.length, totalGroups: new Set(readOnlyMatched.map(fact => fact.construction.constructionId)).size,
    readFields: queryState.readFields, displayLimit: matchedCandidates.length ? 3 : undefined,
    extremum: confirmedFactExtremum(readOnlyMatched, queryState) }) : undefined;
  const formalAnswer = matchedCandidates.length ? `找到 ${matchedCandidates.length} 套符合条件、可以继续选用的参考做法：\n${matchedCandidates.map(candidate =>
    `${renderReferenceCandidate(candidate, false)}${candidate.optionId ? `[[KP:${candidate.optionId}:thicknessMm,productThermalResistance,totalThermalResistance,kValue]]` : ""}`).join("\n\n")}` : undefined;
  const selectionNotes = (outcome?.notes ?? []).filter(note => note === layeredFallbackNote);
  let answer = diagnostics.matchedCount ? [selectionNotes[0], formalAnswer, readOnlyAnswer ? `${formalAnswer ? "另外，原表中还有这些参考档位" : "资料里可参考这些做法"}，可以查看对应原表；它们目前不能直接确认为方案：\n${readOnlyAnswer}` : undefined,
    sourceConflicts.length ? sourceConflicts.filter(conflict => !conflict.observations).map(renderSourceConflict).join("\n") : undefined,
    bindingGaps.length ? `另有 ${bindingGaps.length} 条正式参照行已关联确认原页，但还没有完成档位身份核对，暂不能作为可确认候选；上面保留的是可核验的只读参考。` : undefined,
    unreadableSources.length ? `另有 ${unreadableSources.length} 条来源页当前不可读（未发布、已失效或无权访问），已排除。` : undefined,
    rejectedSourceCount && !bindingGaps.length && !unreadableSources.length ? "部分来源未通过当前确认档位校验，已排除；可核验结果如上。" : undefined,
    diagnostics.partialMissingMetrics?.length ? "部分确认记录未提供所问独立指标，结果仅覆盖具备该指标的记录。" : undefined,
    "以上是已发布资料中的参考值，项目是否达标还需结合适用规范核对。"].filter(Boolean).join("\n\n") : renderReferenceQueryResponse(diagnostics, queryState);
  // 未指定型号/板厚的泛查询，不把与目标值无关的排除记录逐条推给客户；证据完整保留在diagnostics。
  const showSpecConflicts = diagnostics.matchedCount > 0 || queryState.specClass || queryState.schemeId
    || queryState.schemeCode || queryState.productSpecId || queryState.catalogProductId || queryState.thicknessMm != null;
  const visibleConflicts = dataConflicts.filter(conflict => conflict.kind !== "SPEC_THICKNESS_MISMATCH" || showSpecConflicts);
  if (visibleConflicts.length) answer += "\n\n" + visibleConflicts.map(renderReferenceDataConflict).join("\n\n");
  const combinedPages = new Map<string, ReferencePageBlock>();
  for (const page of [...(pages.blocks ?? []), ...(knowledge?.pages ?? [])]) {
    const previous = combinedPages.get(page.page.pageId);
    if (!previous) combinedPages.set(page.page.pageId, { ...page, answerStyle: undefined });
    else previous.matches = [...new Map([...previous.matches, ...page.matches].map(match => [match.optionId, match])).values()];
  }
  const solutionCandidates = matchedCandidates.filter(candidate => candidate.sourcePageId && candidate.sourceVersionId && candidate.optionId || hasPublishedReferenceSource(candidate)).map(referenceSolutionCandidate);
  const readOnlyReferences: KnowledgeTestReferenceContext & { solutionCandidates: SolutionCandidateSnapshot[] } = { pages: [...combinedPages.values()], context: knowledge?.context ?? "", solutionCandidates,
    citationOptionIds: [...new Set([...(knowledge?.citationOptionIds ?? []), ...matchedCandidates.flatMap(candidate => candidate.optionId ? [candidate.optionId] : [])])], authoritative: true, readOnlyPageFacts: !solutionCandidates.length, answer,
    // 正式行与知识页的联合读取不能把知识内部扩展的文档范围当作用户的新筛选条件。
    queryDiagnostics: diagnostics, requestQuery: queryState, query: matchedCandidates.length ? queryState : knowledge?.query?.documentIds?.length ? knowledge.query : queryState,
    totalMatched: diagnostics.matchedCount, totalGroups: knowledge?.totalGroups };
  return { policy, queryState, outcome, pages, nearbyPages, identityPages, candidates: matchedCandidates, matchedCandidates,
    nearbyCandidates: nearbyPages.candidates, nearbyRaw, identityMatchedButMetricFailed: identityPages.candidates,
    matchedCount, knowledge, readOnlyReferences, sourceAssociations, sourceConflicts, queryDiagnostics: diagnostics,
    candidateQualifications: matchedCandidates.map(candidate => ({ candidateId: candidate.id,
      confirmationEligible: Boolean(candidate.sourcePageId && candidate.sourceVersionId && candidate.optionId || hasPublishedReferenceSource(candidate)),
      qualification: candidate.sourcePageId && candidate.sourceVersionId && candidate.optionId || hasPublishedReferenceSource(candidate) ? "FORMAL_CANDIDATE" as const : "READ_ONLY_REFERENCE" as const })),
    readOnlyFacts: [...knowledgeRecords.filter(row => readOnlyIds.includes(row.optionId!) || sourceConflicts.some(conflict => conflict.optionId === row.optionId)),
      ...scopedFormal.filter(row => sourceConflicts.some(conflict => conflict.thermalRowId === row.id))],
    /** 零命中时的只读取值概览与「数据缺列」诊断，交给回答层区分话术 */
    metricScope: diagnostics.metricScopes.length === 1 ? diagnostics.metricScopes[0] : undefined,
    missingMetricFields: diagnostics.missingMetrics,
    matchedSystemHint: query.systemHint ? formal.length > 0 : null, isFallback: false,
    notes: [...(outcome?.notes ?? [])] };
}
