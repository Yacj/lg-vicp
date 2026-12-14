import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { constructionSchemes, knowledgeDocuments, knowledgeDocumentVersions, knowledgePages, thermalReferenceRows } from "../../db/schema.js";
import { readPageRecognitionMeta } from "../../shared/page-recognition.js";
import { buildKnowledgePageRenderModel, THERMAL_PAGE_FIELDS } from "../../shared/knowledge-page-render.js";
import { getPageImageDownloadName } from "../knowledge/knowledge-page-image.js";
import type { WikiHit } from "../knowledge/knowledge.service.js";
import { budgetKnowledgeTestReferences, formatConfirmedLookupAnswer, KnowledgeReferenceCitationStream, matchConfirmedPageOptions, thermalLookupPrimaryFields, type KnowledgeTestReferenceContext } from "../knowledge/knowledge-test-reference.js";
import { env } from "../../config/env.js";
import { isReferencePageConsumable } from "./reference-page-access.js";
import { buildHighlights, REFERENCE_PAGE_LIMIT, type ReferencePageBlock, type ReferencePageMatch } from "./reference-page.js";
import { normalizeConversationLookupQuery } from "./tools/thermal-lookup.js";
import { visiblePageLabel } from "../../shared/page-label.js";
import { readableRenderModel } from "../../shared/readable-page-render.js";
import { compactCandidateResult } from "./tools/thermal-lookup.js";
import { referenceSolutionCandidate, type SolutionCandidateSnapshot } from "./solution-workflow.js";
import { confirmedReferenceQuery } from "./structured-reference-query.js";
import type { ThermalQueryState } from "../thermal/thermal-query-state.js";
import { queryConfirmedPageFacts, confirmedFactExtremum, inspectConfirmedPageFacts, type ConfirmedPageFact } from "../knowledge/confirmed-page-facts.js";
import type { ConstraintCandidate } from "../thermal/thermal-query-state.js";
import { confirmedPageSourceAudit } from "../../shared/confirmed-page-source-audit.js";

/** 只重查上次已展示/显式选择的资料范围；不把热工表未命中升级为全库宽查。 */
export async function querySelectedKnowledgeCandidates(app: FastifyInstance, query: ThermalQueryState, projectId: string | null) {
  if (!query.documentIds?.length && !query.knowledgeVersionIds?.length) return [];
  const ids = await app.db.select({ id: knowledgePages.id }).from(knowledgePages).where(and(
    query.documentIds?.length ? inArray(knowledgePages.documentId, query.documentIds) : undefined,
    query.knowledgeVersionIds?.length ? inArray(knowledgePages.versionId, query.knowledgeVersionIds) : undefined));
  const readable = await readConsumableReferencePages(app, ids.map(page => page.id), projectId);
  const snapshots = readable.flatMap(({ page, document }) => {
    const data = readPageRecognitionMeta(page.metadata).confirmedStructuredData;
    return data ? [{ page, data, model: buildKnowledgePageRenderModel(page.id, data)!, systemId: document.insulationSystemId }] : [];
  });
  return matchConfirmedPageOptions(snapshots, "", query, undefined).map(candidate => ({
    ...compactCandidateResult(candidate), candidateId: candidate.candidateId, sourceType: "REFERENCE" as const,
    referenceKind: "KNOWLEDGE_PAGE" as const, constructionCode: candidate.scheme.code, optionId: candidate.candidateId,
    sourceVersionId: candidate.sourceVersionId, sourcePageLabel: visiblePageLabel(readable.find(row => row.page.id === candidate.sourcePageId)!.page)
  }));
}

export async function readConsumableReferencePages(app: FastifyInstance, pageIds: readonly string[], projectId: string | null,
  options?: { allowNonCurrent?: boolean }) {
  if (!pageIds.length) return [];
  const rows = await app.db.select({ page: knowledgePages, document: knowledgeDocuments, version: knowledgeDocumentVersions })
    .from(knowledgePages)
    .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, knowledgePages.documentId))
    .innerJoin(knowledgeDocumentVersions, and(eq(knowledgeDocumentVersions.id, knowledgePages.versionId), eq(knowledgeDocumentVersions.documentId, knowledgePages.documentId)))
    .where(and(inArray(knowledgePages.id, [...new Set(pageIds)]), projectId ? or(isNull(knowledgeDocuments.projectId), eq(knowledgeDocuments.projectId, projectId)) : isNull(knowledgeDocuments.projectId)));
  /**
   * 回退模式下只要求文档仍有效：有些系统的图集页全挂在已停用的旧版本上，
   * 严格校验会把它们全部过滤掉，结果客户查到了档位却一张表都没有。
   */
  if (options?.allowNonCurrent) {
    return rows.filter(({ document }) => document.status === "ACTIVE" && !document.deletedAt);
  }
  return rows.filter(({ document, version }) => isReferencePageConsumable({
    versionId: version.id, versionStatus: version.status, usageMode: version.usageMode,
    documentStatus: document.status, documentDeletedAt: document.deletedAt, currentVersionId: document.currentVersionId,
    effectiveDate: version.effectiveDate, expiryDate: version.expiryDate, projectId: document.projectId
  }, undefined, projectId)).map(row => {
    const audit = confirmedPageSourceAudit(row.page);
    return audit ? { ...row, page: { ...row.page, pageLabel: audit.printedLabel, pageLabelSource: "VISUAL_MATCH", pageLabelVerified: !!audit.printedLabel } } : row;
  });
}

type SourceRow = Awaited<ReturnType<typeof readConsumableReferencePages>>[number];
export async function toReferencePageBlock(app: FastifyInstance, { page, document }: SourceRow): Promise<ReferencePageBlock> {
  let imageUrl = "";
  if (page.pageImageObjectKey) {
    try { imageUrl = await app.storage.createDownloadUrl(page.pageImageObjectKey, getPageImageDownloadName(page.pageImageObjectKey, page.physicalPageNumber), 3600); }
    catch { app.log.warn({ pageId: page.id }, "来源页图片暂不可用，保留确认表格"); }
  }
  const model = readableRenderModel(page.id, page.metadata, visiblePageLabel(page), page.versionId);
  const sourceIssues = confirmedPageSourceAudit(page)?.issues;
  return { type: "REFERENCE_PAGE", ...(sourceIssues?.length ? { sourceIssues: [...sourceIssues] } : {}), page: { documentId: document.id, pageId: page.id, documentTitle: document.title,
    versionId: page.versionId, pageLabelSource: page.pageLabelSource, pageLabelVerified: page.pageLabelVerified,
    docNumber: document.docNumber,
    pageNumber: page.physicalPageNumber, physicalPageNumber: page.physicalPageNumber,
    ...(visiblePageLabel(page) ? { pageLabel: visiblePageLabel(page)! } : {}), imageUrl },
    renderModel: model,
    matches: [], summary: {}, highlights: [] };
}

/** C 端只从本轮有权检索/选中的当前发布版本读取确认档位，不复用 B 端草稿接口。 */
export async function loadPublishedKnowledgeReferences(app: FastifyInstance, hits: readonly WikiHit[], projectId: string | null, message: string, lookup?: ReturnType<typeof normalizeConversationLookupQuery>["query"], options?: { completePublishedScope: boolean }): Promise<KnowledgeTestReferenceContext & {
  solutionCandidates?: SolutionCandidateSnapshot[]; diagnosticRows?: ConstraintCandidate[]; confirmedFacts?: ConfirmedPageFact[]; allConfirmedFacts?: ConfirmedPageFact[];
}> {
  if (lookup?.referenceSetIds?.length) return { context: "", pages: [] };
  // 语义已grounding的独立查表不能依赖全文检索top-N；继承/显式资料范围仍严格保留。
  const freshFactScope = options?.completePublishedScope || lookup?.parserSource === "LLM" && lookup.intent === "REFERENCE_LOOKUP"
    && !lookup.documentIds && !lookup.knowledgeVersionIds
    && Boolean(lookup.filters?.length || lookup.pageLabel || lookup.applicationPart || lookup.roofForm || lookup.placement || lookup.placements?.length || lookup.constructionCodes?.length || lookup.schemeCode || lookup.specClass);
  const versionIds = [...new Set(lookup?.knowledgeVersionIds ?? hits.map(hit => hit.versionId))];
  if (!versionIds.length && !freshFactScope) return { context: "", pages: [] };
  const normalized = confirmedReferenceQuery(message, lookup);
  const numeric = normalized.authoritative || Boolean(options?.completePublishedScope && lookup && !lookup.unresolved?.length);
  const sourceIds = [...new Set(hits.map(hit => hit.pageId).filter((id): id is string => Boolean(id)))];
  const rows = freshFactScope ? await app.db.select({ id: knowledgePages.id }).from(knowledgePages)
    .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, knowledgePages.documentId))
    .where(and(eq(knowledgePages.versionId, knowledgeDocuments.currentVersionId), eq(knowledgeDocuments.status, "ACTIVE"), isNull(knowledgeDocuments.deletedAt),
      projectId ? or(isNull(knowledgeDocuments.projectId), eq(knowledgeDocuments.projectId, projectId)) : isNull(knowledgeDocuments.projectId),
      lookup?.documentIds ? inArray(knowledgePages.documentId, lookup.documentIds) : undefined,
      lookup?.knowledgeVersionIds ? inArray(knowledgePages.versionId, lookup.knowledgeVersionIds) : undefined,
      // 印刷页码在只读核验投影后筛选，数据库旧物理页签不能提前排除真实印刷页。
      ))
    : await app.db.select({ id: knowledgePages.id }).from(knowledgePages)
      .where(and(inArray(knowledgePages.versionId, versionIds), numeric ? undefined : inArray(knowledgePages.id, sourceIds)));
  const readable = await readConsumableReferencePages(app, rows.map(row => row.id), projectId);
  const snapshots = readable.flatMap(({ page, document }) => {
    const data = readPageRecognitionMeta(page.metadata).confirmedStructuredData;
    return data ? [{ page, data, model: buildKnowledgePageRenderModel(page.id, data)!, systemId: document.insulationSystemId }] : [];
  });
  if (!snapshots.length && !numeric) return { context: "", pages: [] };
  const matchingDiagnostics = { excludedMissingCoreFields: 0, excludedMissingBaseMaterial: 0 };
  const inspection = numeric ? inspectConfirmedPageFacts(snapshots, normalized.query) : undefined;
  const pageFacts = numeric && (options?.completePublishedScope || snapshots.some(snapshot => snapshot.data.schemaVersion === 2)) ? inspection!.facts : undefined;
  const matched = numeric && !pageFacts ? matchConfirmedPageOptions(snapshots, message, normalized.query, normalized.structured, matchingDiagnostics) : undefined;
  const ids = pageFacts ? [...new Set(pageFacts.map(fact => fact.pageId))].slice(0, REFERENCE_PAGE_LIMIT)
    : matched ? [...new Set(matched.map(candidate => candidate.sourcePageId!))].slice(0, REFERENCE_PAGE_LIMIT) : sourceIds.slice(0, REFERENCE_PAGE_LIMIT);
  const pages = await Promise.all(ids.flatMap(id => {
    const row = readable.find(item => item.page.id === id);
    return row ? [toReferencePageBlock(app, row)] : [];
  }));
  if (numeric) pages.forEach(page => { if (!pageFacts) page.answerStyle = "THERMAL_SOLUTIONS"; page.primaryFieldKeys = thermalLookupPrimaryFields(normalized.query.filters, normalized.structured?.compareMetric); });
  const selectedIds = pageFacts ? pageFacts.filter(fact => ids.includes(fact.pageId)).map(fact => fact.option.optionId).slice(0, 12)
    : matched?.filter(candidate => ids.includes(candidate.sourcePageId!)).map(candidate => candidate.candidateId).slice(0, numeric ? 12 : 3);
  const budget = budgetKnowledgeTestReferences(pages, selectedIds, env.AI_CONTEXT_BUCKET_KNOWLEDGE_TOKENS);
  const solutionCandidates = matched?.filter(candidate => budget.citationOptionIds.includes(candidate.candidateId)).map(candidate => {
    const page = readable.find(({ page }) => page.id === candidate.sourcePageId)!.page;
    return { ...referenceSolutionCandidate(compactCandidateResult(candidate)), referenceKind: "KNOWLEDGE_PAGE" as const,
      thermalReferenceRowId: undefined, optionId: candidate.candidateId, sourceDocumentId: page.documentId, sourceVersionId: page.versionId,
      sourcePageLabel: visiblePageLabel(page) };
  });
  const totalMatched = pageFacts?.length ?? matched?.length ?? 0;
  const totalGroups = pageFacts ? new Set(pageFacts.map(fact => fact.construction.constructionId)).size : new Set(matched?.map(candidate => candidate.scheme.substrateMaterial)).size;
  // 后续改条件必须回到同一已消费版本查询，不能退回仅有示例行的全局热工表。
  const scopedQuery = { ...normalized.query, documentIds: [...new Set(readable.map(row => row.document.id))],
    knowledgeVersionIds: [...new Set(readable.map(row => row.version.id))] };
  return { pages, ...budget, authoritative: numeric, ...(pageFacts ? { readOnlyPageFacts: true } : {}), solutionCandidates, totalMatched, totalGroups, matchingDiagnostics, query: scopedQuery,
    queryDiagnostics: inspection?.diagnostics, diagnosticRows: inspection?.rows, confirmedFacts: inspection?.facts, allConfirmedFacts: inspection?.all,
    ...(numeric ? { answer: formatConfirmedLookupAnswer(pages, budget.citationOptionIds, normalized.query.filters ?? [],
      { scopeLabel: "本次参考资料中", emptyHint: "当前没有可核验的完整确认档位，可以调整厚度、构造或资料范围再查询。", compact: true,
        totalMatched, totalGroups, readFields: normalized.query.readFields, structured: normalized.structured, readOnlyPageFacts: Boolean(pageFacts), diagnostics: inspection?.diagnostics, extremum: pageFacts ? confirmedFactExtremum(pageFacts, normalized.query) : undefined }) } : {}) };
}

/**
 * 构造编号归一：去掉部位前缀，并把 OCR/录入常出现的「=」当成「-」。
 * 线上真实案例：当前版本第 49 页把「外墙A1-3」记成了「A1=3」，
 * 于是按编号永远命中不了这一页，只好退到另一份同样编号 A1-3 的图集页——
 * 那张页属于「复合保温板外贴热固聚苯板」系统，客户看到的表就串了系统。
 */
export function normalizeConstructionCode(code: unknown) {
  return String(code ?? "")
    .trim()
    .replace(/^(外墙|屋面|屋顶)/, "")
    .replace(/[=＝]/g, "-")
    .trim();
}

/** 元数据仅取正式标识，数值与表格重读当前确认快照；旧快照 ID 失效就省略引用。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function referencePageLocators(metadata: unknown) {
  const pages = asRecord(metadata)?.referencePages;
  return Array.isArray(pages) ? pages.flatMap(value => {
    const item = asRecord(value); if (!item) return [];
    const page = asRecord(item.page) ?? item;
    return typeof page.pageId === "string" && typeof page.documentId === "string" ? [{ item, pageId: page.pageId, documentId: page.documentId }] : [];
  }).slice(0, REFERENCE_PAGE_LIMIT) : [];
}

export function restoreReferencePageMatches(current: ReferencePageBlock, stored: Record<string, unknown>): ReferencePageBlock | null {
  const storedPage = asRecord(stored.page) ?? stored;
  if (storedPage.versionId != null && storedPage.versionId !== current.page.versionId) return null;
  const oldMatches = Array.isArray(stored.matches) ? stored.matches : [];
  const matches: ReferencePageMatch[] = oldMatches.flatMap(value => {
    const item = asRecord(value); if (!item || typeof item.optionId !== "string" || item.pageId !== current.page.pageId) return [];
    if (item.confirmedRevision != null && item.confirmedRevision !== current.renderModel?.confirmedRevision) return [];
    const construction = current.renderModel?.constructions.find(row => row.constructionId === item.constructionId);
    const option = construction?.options.find(row => row.optionId === item.optionId);
    if (!construction || !option) return [];
    const fieldKeys = THERMAL_PAGE_FIELDS.filter(key => Array.isArray(item.fieldKeys) && item.fieldKeys.includes(key) && option[key] != null);
    if (!fieldKeys.length) return [];
    const summary = { constructionCode: construction.constructionCode ?? undefined, systemType: construction.systemName ?? undefined,
      thicknessMm: option.thicknessMm ?? undefined, productThermalResistance: option.productThermalResistance ?? undefined,
      totalThermalResistance: option.totalThermalResistance ?? undefined, kValue: option.kValue ?? undefined,
      lambda: construction.material?.lambda ?? undefined, alpha: construction.material?.alpha ?? undefined };
    return [{ pageId: current.page.pageId, constructionId: construction.constructionId, optionId: option.optionId, fieldKeys,
      ...(current.renderModel?.confirmedRevision ? { confirmedRevision: current.renderModel.confirmedRevision } : {}),
      ...(typeof item.answerOffset === "number" && Number.isSafeInteger(item.answerOffset) && item.answerOffset >= 0 ? { answerOffset: item.answerOffset } : {}),
      summary, highlights: buildHighlights({ id: option.optionId, ...summary }, construction.sourceColumns) }];
  });
  if (oldMatches.some(value => typeof asRecord(value)?.optionId === "string") && !matches.length) return null;
  if (matches.length) return { ...current, matches, summary: matches[0]!.summary, highlights: matches[0]!.highlights,
    ...(stored.answerStyle === "THERMAL_SOLUTIONS" ? { answerStyle: "THERMAL_SOLUTIONS" as const,
      primaryFieldKeys: THERMAL_PAGE_FIELDS.filter(key => Array.isArray(stored.primaryFieldKeys) && stored.primaryFieldKeys.includes(key)) } : {}) };
  // 老消息仅有图片：保留原页入口，不通过旧 summary 数字推测当前档位。
  return current.page.imageUrl ? current : null;
}

export async function hydrateMessageReferencePages(app: FastifyInstance, messages: readonly { id: string; metadata: unknown }[], projectId: string | null) {
  const locators = messages.flatMap(message => referencePageLocators(message.metadata).map(locator => ({ ...locator, messageId: message.id })));
  const readable = await readConsumableReferencePages(app, locators.map(locator => locator.pageId), projectId);
  const pages = await Promise.all(readable.map(row => toReferencePageBlock(app, row)));
  const result = new Map<string, ReferencePageBlock[]>();
  for (const locator of locators) {
    const page = pages.find(item => item.page.pageId === locator.pageId && item.page.documentId === locator.documentId);
    if (!page) continue;
    const restored = restoreReferencePageMatches(page, locator.item);
    if (restored) result.set(locator.messageId, [...(result.get(locator.messageId) ?? []), restored]);
  }
  return result;
}

export function resolveConfirmedReferenceAnswer(answer: string, pages: readonly ReferencePageBlock[]) {
  const stream = new KnowledgeReferenceCitationStream();
  const text = stream.push(answer, true);
  return { text, pages: stream.resolve(pages).map(page => page.renderModel?.schemaVersion === 2 ? page : { ...page, answerStyle: "THERMAL_SOLUTIONS" as const }) };
}

export async function persistMessageReferencePages(app: FastifyInstance, references: readonly unknown[], projectId: string | null) {
  const locators = referencePageLocators({ referencePages: references });
  const rows = await readConsumableReferencePages(app, locators.map(locator => locator.pageId), projectId);
  return locators.flatMap(locator => {
    const row = rows.find(item => item.page.id === locator.pageId && item.document.id === locator.documentId);
    if (!row) return [];
    const renderModel = readableRenderModel(row.page.id, row.page.metadata, visiblePageLabel(row.page), row.page.versionId);
    const current: ReferencePageBlock = { type: "REFERENCE_PAGE", page: { documentId: row.document.id, pageId: row.page.id,
      documentTitle: row.document.title, versionId: row.page.versionId, pageNumber: row.page.physicalPageNumber, imageUrl: "" },
      renderModel, matches: [], summary: {}, highlights: [] };
    const hasMatches = Array.isArray(locator.item.matches) && locator.item.matches.length > 0;
    const restored = hasMatches ? restoreReferencePageMatches(current, locator.item) : undefined;
    if (hasMatches && !restored) return [];
    // 白名单投影，既兼容历史平铺结构也避免持久化临时URL或工具内部数据。
    return [{ documentId: locator.documentId, pageId: locator.pageId, documentTitle: row.document.title, docNumber: row.document.docNumber,
      versionId: row.page.versionId,
      pageLabel: row.page.pageLabel, physicalPageNumber: row.page.physicalPageNumber,
      pageImageObjectKey: row.page.pageImageObjectKey, renderModel,
      ...(locator.item.answerStyle === "THERMAL_SOLUTIONS" ? { answerStyle: "THERMAL_SOLUTIONS" as const } : {}),
      primaryFieldKeys: THERMAL_PAGE_FIELDS.filter(key => Array.isArray(locator.item.primaryFieldKeys) && locator.item.primaryFieldKeys.includes(key)),
      summary: restored?.summary ?? {}, highlights: restored?.highlights ?? [], matches: restored?.matches ?? [] }];
  });
}

/**
 * 选型结果也带上原版参考页表格。
 *
 * 候选本身不带 sourcePageId（带了会被判定「无发布来源」而失效），
 * 这里按构造编号反查知识页，只用于渲染表格与“查看参考页/全屏看表格”，不回写候选有效性。
 * 同时把命中档位换算成 matches：表格里对应那一行的传热系数会被高亮，客户一眼看到对上的是哪一档。
 */
export async function referencePagesByConstructionCodes(
  app: FastifyInstance,
  candidates: ReadonlyArray<{ constructionCode?: string | null, thicknessMm?: number | null, kValue?: number | null, systemName?: string | null }>,
  projectId: string | null
) {
  const strip = normalizeConstructionCode
  const wanted = new Set(candidates.map(item => strip(item.constructionCode)).filter(Boolean))
  if (!wanted.size) return [];
  /**
   * 只认「当前版本」的页面。
   * 之前把所有版本的页面一起扫，旧版本先命中并占满名额，
   * 随后的可读性校验又把它们全过滤掉，结果一张表都出不来。
   */
  const collectPages = async (currentOnly: boolean) => app.db.select({ id: knowledgePages.id, metadata: knowledgePages.metadata, pageLabel: knowledgePages.pageLabel })
    .from(knowledgePages)
    .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, knowledgePages.documentId))
    .where(currentOnly
      ? and(
        eq(knowledgeDocuments.status, "ACTIVE"),
        isNull(knowledgeDocuments.deletedAt),
        eq(knowledgeDocuments.currentVersionId, knowledgePages.versionId)
      )
      : and(eq(knowledgeDocuments.status, "ACTIVE"), isNull(knowledgeDocuments.deletedAt)));
  let pages = await collectPages(true);
  if (!pages.length) pages = await collectPages(false);
  /**
   * 同一构造常常有新、旧两个版本的页同时存在：旧页解析出的 systemName 是空的，
   * 一起返回就会出现两张同样的表，而且第一张没有系统名。
   * 这里按构造去重，优先保留解析出系统名的那一页。
   *
   * 编号列不全靠 constructionCode：图集里「外墙F4-1」这类构造没有型号列，
   * 解析出来 constructionCode 是 null、编号落在 systemName 上。
   * 只看 constructionCode 会让整条 F 系列（预制混凝土保温/夹心外墙板）永远匹配不到页，
   * 表现为「查到 10 个档位却没有表格」。编号取不到时用 systemName 兜底。
   *
   * 构造编号在不同图集里会重号（A1-3 在薄抹灰和外贴复合保温板里都有），
   * 光按编号取页可能拿到别家系统的页、于是「有表格但没高亮」。
   * 同一编号有多页竞争时，优先选「厚度 + K 真能对上候选档位」的那一页。
   */
  const codeOf = (system: { constructionCode?: string | null, systemName?: string | null }) =>
    strip(system.constructionCode) || strip(system.systemName)
  const candidatesByCode = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const code = strip(candidate.constructionCode);
    if (!code) continue;
    candidatesByCode.set(code, [...(candidatesByCode.get(code) ?? []), candidate]);
  }
  const rowHits = (options: ReadonlyArray<{ thicknessMm?: number | null, kValue?: number | null }>, code: string) => {
    const rows = candidatesByCode.get(code) ?? [];
    let hits = 0;
    for (const candidate of rows) {
      /**
       * 两道命中方式，任一成立即可：
       *   ① 厚度 + K 都对上（当量口径走这条，档位厚度就是成品厚度）
       *   ② 只有 K 对上（分层口径走这条：候选的厚度含固定层，
       *      页内档位列的是芯材，厚度永远对不上；但 K 在两种口径下是同一个值）
       * 只要求 ① 会让分层一张页都匹配不到——实测 SEL_REF_PAGES count=0。
       */
      const kHit = (option: { thicknessMm?: number | null, kValue?: number | null }) =>
        candidate.kValue != null && Math.abs(Number(option.kValue) - Number(candidate.kValue)) < 1e-4;
      const hit = options.some(option =>
        (Math.abs(Number(option.thicknessMm) - Number(candidate.thicknessMm)) < 1e-6
          && (candidate.kValue == null || Math.abs(Number(option.kValue) - Number(candidate.kValue)) < 1e-4))
        || kHit(option));
      if (hit) hits += 1;
    }
    return hits;
  };
  /** 重号时再看系统名：候选带着体系名，页面系统名对得上才可能是同一套。 */
  const looseName = (value: unknown) => String(value ?? "").replace(/\s/g, "");
  const nameHits = (pageSystemName: unknown, code: string) => {
    const pageName = looseName(pageSystemName);
    if (!pageName || pageName === looseName(`外墙${code}`) || pageName === looseName(`屋面${code}`)) return 0;
    const rows = candidatesByCode.get(code) ?? [];
    return rows.some(row => {
      const rowName = looseName(row.systemName);
      return rowName && (rowName === pageName || rowName.includes(pageName) || pageName.includes(rowName));
    }) ? 1 : 0;
  };
  const matchPages = (rows: Array<{ id: string, metadata: unknown, pageLabel?: string | null }>) => {
    const best = new Map<string, { id: string, score: number, rowHits: number, nameHits: number }>();
    for (const row of rows) {
      const systems = (row.metadata as { confirmedStructuredData?: { systems?: Array<{ constructionCode?: string, systemName?: string, options?: Array<{ thicknessMm?: number, kValue?: number }> }> } } | null)
        ?.confirmedStructuredData?.systems ?? [];
      for (const system of systems) {
        const code = codeOf(system);
        if (!code || !wanted.has(code)) continue;
        const named = Boolean(String(system.systemName ?? "").trim());
        const hits = rowHits(system.options ?? [], code);
        const namedHits = nameHits(system.systemName, code);
        const score = hits * 4 + namedHits * 2 + (named ? 1 : 0);
        const existing = best.get(code);
        if (!existing || score > existing.score) best.set(code, { id: row.id, score, rowHits: hits, nameHits: namedHits });
      }
    }
    /**
     * 只按编号对上的页不算数：同一编号在不同图集里重号，
     * 之前就会出现「表格是别家系统、而且没有任何高亮」的情况。
     * 候选带着厚度和 K 时，页面里至少要有一档真能对上（或体系名对得上）才采用。
     */
    return [...best.entries()]
      .filter(([code, item]) => {
        const rows = candidatesByCode.get(code) ?? [];
        const numeric = rows.some(row => row.thicknessMm != null && row.kValue != null);
        return !numeric || item.rowHits > 0 || item.nameHits > 0;
      })
      .map(([, item]) => item.id)
      .slice(0, 20);
  };
  let pageIds = matchPages(pages);
  /**
   * 屋面页解析出来没有构造编号（constructionCode 为 null），只按编号匹配永远命中不了，
   * 结果就是「查到 12 个档位，却一张表都没有」。
   * 编号全空时改按部位匹配：屋面项目的候选编号都以「屋面」开头，据此回捞屋面页。
   */
  if (!pageIds.length) {
    const roofWanted = candidates.some(item => /屋面|屋顶/.test(String(item.constructionCode ?? "")));
    if (roofWanted) {
      /**
       * 屋面页没有构造编号，当量页与分层页标题又完全一样，靠 K 值猜不准（两者区间重叠）。
       * 档位表里记着每一条是从哪一页导入的（evidence_ref），这是唯一精确的对应关系：
       * 拿候选的构造 + 厚度 + K 反查来源页，再按页号取页。
       */
      const codes = [...new Set(candidates.map(item => String(item.constructionCode ?? "").trim()).filter(Boolean))];
      const labelHits = new Set<string>();
      if (codes.length) {
        try {
          const rows = await app.db.select({
            code: constructionSchemes.schemeCode,
            thickness: thermalReferenceRows.thicknessMm,
            k: thermalReferenceRows.kValue,
            ref: thermalReferenceRows.evidenceRef
          }).from(thermalReferenceRows)
            .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
            .where(inArray(constructionSchemes.schemeCode, codes));
          for (const row of rows) {
            const matched = candidates.some(candidate =>
              String(candidate.constructionCode ?? "").trim() === row.code
              && Math.abs(Number(candidate.thicknessMm ?? NaN) - Number(row.thickness)) < 1e-6
              && Math.abs(Number(candidate.kValue ?? NaN) - Number(row.k)) < 1e-4);
            const label = String(row.ref ?? "").match(/\d+/)?.[0];
            if (matched && label) labelHits.add(label);
          }
        } catch { /* 查不到就退回按部位挑页 */ }
      }
      if (labelHits.size) {
        const byLabel = pages.filter((row) => {
          const label = String(row.pageLabel ?? "").match(/\d+/)?.[0];
          return label && labelHits.has(label);
        }).map(row => row.id);
        if (byLabel.length) pageIds = byLabel.slice(0, 8);
        if (process.env.SEL_DEBUG) console.warn("REF_BY_EVIDENCE", JSON.stringify({ labels: [...labelHits], pages: pageIds.length }));
      }
    }
  }
  if (!pageIds.length) {
    const roofWanted = candidates.some(item => /屋面|屋顶/.test(String(item.constructionCode ?? "")));
    if (roofWanted) {
      /**
       * 型号在两边写法不同：构造编号用「Ⅲ」，页标题用拉丁「III」。
       * 统一折成阿拉伯数字再比，避免只选 Ⅱ型 却把三型的页全端出来。
       */
      const toArabic = (text: string) => text
        .replace(/[ⅠⅡⅢⅣⅤ]/g, ch => ({ "Ⅰ": "1", "Ⅱ": "2", "Ⅲ": "3", "Ⅳ": "4", "Ⅴ": "5" }[ch] ?? ch))
        .replace(/\b(I{1,3}|IV|V)(?=型)/g, roman => String({ I: 1, II: 2, III: 3, IV: 4, V: 5 }[roman] ?? ""));
      const wantedTypes = new Set(candidates
        .map(item => toArabic(String(item.constructionCode ?? "")).match(/\d/)?.[0] ?? "")
        .filter(Boolean));
      const matchByPart = (rows: Array<{ id: string, metadata: unknown }>) => {
        const hit = rows.filter((row) => {
          const csd = (row.metadata as { confirmedStructuredData?: { pageTitle?: string, systems?: Array<{ systemName?: string }> } } | null)?.confirmedStructuredData;
          if (!csd) return false;
          const haystack = `${csd.pageTitle ?? ""} ${(csd.systems ?? []).map(system => system.systemName ?? "").join(" ")}`;
          if (!/屋面|屋顶/.test(haystack)) return false;
          if (!wantedTypes.size) return true;
          const normalized = toArabic(haystack);
          return [...wantedTypes].some(type => normalized.includes(`${type}型`));
        });
        /**
         * 屋面的当量页与分层页标题一模一样，只能靠数值区分：同一厚度下两者 K 差一倍。
         * 候选里带着客户实际选中的 K，取「页内档位与候选 K 最接近」的那一批页；
         * 不能要求厚度相等——候选最薄到 10mm，而页内档位从 15mm 起，那样全部对不上。
         */
        const scored = hit.map((row: { id: string, metadata: unknown }) => {
          const systems = (row.metadata as { confirmedStructuredData?: { systems?: Array<{ options?: Array<{ thicknessMm?: number, kValue?: number }> }> } } | null)
            ?.confirmedStructuredData?.systems ?? [];
          let best = Number.POSITIVE_INFINITY;
          for (const system of systems) {
            for (const option of system.options ?? []) {
              const k = Number(option.kValue);
              if (!Number.isFinite(k)) continue;
              for (const candidate of candidates) {
                const candidateK = Number(candidate.kValue ?? NaN);
                if (!Number.isFinite(candidateK)) continue;
                best = Math.min(best, Math.abs(k - candidateK));
              }
            }
          }
          return { id: row.id, score: best };
        });
        const finite = scored.filter(item => Number.isFinite(item.score));
        if (finite.length) {
          // 只留最接近的一档：阈值放宽到 0.05 会把当量页（K 差 0.06 以上）也拉进来，
          // 于是同一构造又出现两张表，正是客户反馈的「表格重复」。
          const best = Math.min(...finite.map(item => item.score));
          const aligned = finite.filter(item => item.score <= best + 0.01).map(item => item.id);
          if (aligned.length) return aligned.slice(0, 8);
        }
        return hit.map(row => row.id).slice(0, 8);
      };
      pageIds = matchByPart(pages);
      if (!pageIds.length) pageIds = matchByPart(await collectPages(false));
      if (process.env.SEL_DEBUG) console.warn("REF_BY_PART", JSON.stringify({ types: [...wantedTypes], pageIds: pageIds.length }));
    }
  }
  /**
   * 当前版本里可能只有别的构造的页，此时集合非空但一个都匹配不上，
   * 以前会直接拿空列表去读（必然 0 页），回退也跟着空转。
   * 匹配为空时重查全部页面再筛一次。
   */
  if (!pageIds.length && pages.length) {
    const allPages = await collectPages(false);
    pageIds = matchPages(allPages);
  }
  if (process.env.SEL_DEBUG) console.warn("REF_QUERY", JSON.stringify({ wanted: [...wanted].slice(0, 6), total: wanted.size, pageIds: pageIds.length }));
  let rows = await readConsumableReferencePages(app, pageIds, projectId);
  if (!rows.length) {
    // 当前版本里没有这些构造，退一步用该文档的可用页面，至少让客户看到参数表
    if (process.env.SEL_DEBUG) console.warn("REF_FALLBACK", JSON.stringify({ pageIds: pageIds.length }));
    rows = await readConsumableReferencePages(app, pageIds, projectId, { allowNonCurrent: true });
  }
  if (process.env.SEL_DEBUG) console.warn("REF_READ", JSON.stringify({ rows: rows.length }));
  const blocks = await Promise.all(rows.map(row => toReferencePageBlock(app, row)));

  // 命中的档位 → 表格高亮：按构造编号 + 厚度对齐到页内 optionId
  return blocks.map((block) => {
    const constructions = block.renderModel?.constructions ?? [];
    const matches = candidates.flatMap((candidate) => {
      /**
       * 屋面页的构造编号是空的（页里只有「平屋面（正置）」这类描述），
       * 只按编号找会一条都匹配不上，客户看到的就是「有表格但没有高亮」。
       * 编号对不上时改用厚度 + K 值定位：同页同厚度下两口径 K 差一倍，两者一起比是唯一的。
       */
      const candidateCode = strip(candidate.constructionCode);
      // 候选编号为空时不能直接比：页里多套构造的编号也都是空，会全部误判成「编号命中」
      const byCode = candidateCode ? constructions.find(item => strip(item.constructionCode) === candidateCode) : undefined;
      /**
       * 找到构造后优先按 K 定位档位：
       * 分层口径下候选厚度含固定层（20mm）、页内档位是芯材（40mm），厚度永远对不上，
       * 只按厚度找会一条都命中不了。K 在两种口径下是同一个数，最可靠。
       */
      const pickByK = (construction: typeof constructions[number]) => candidate.kValue == null
        ? undefined
        : construction.options.find(item => Math.abs(Number(item.kValue) - Number(candidate.kValue)) < 1e-4);
      const found = byCode
        ? { construction: byCode, option: pickByK(byCode) ?? byCode.options.find(item => Number(item.thicknessMm) === Number(candidate.thicknessMm)) }
        : (() => {
          for (const construction of constructions) {
            const option = pickByK(construction) ?? construction.options.find(item =>
              Number(item.thicknessMm) === Number(candidate.thicknessMm)
              && (candidate.kValue == null || Math.abs(Number(item.kValue) - Number(candidate.kValue)) < 1e-4));
            if (option) return { construction, option };
          }
          return { construction: undefined, option: undefined };
        })();
      const { construction, option } = found;
      if (!construction || !option)
        return [];
      const plateMm = candidate.thicknessMm != null ? Number(candidate.thicknessMm) : null;
      const coreMm = option.thicknessMm != null ? Number(option.thicknessMm) : null;
      const sysName = String(candidate.systemName ?? construction.systemName ?? "");
      const coreLabel = /Y型.*外模板/.test(sysName) ? "岩棉条"
        : /外贴热固|复合保温板外贴/.test(sysName) ? "热固复合聚苯板（G型）"
          : /CB型|G型.*外模板|超低能耗/.test(sysName) ? "聚苯板"
            : "真空绝热板";
      const summary = plateMm != null && coreMm != null && Number.isFinite(plateMm) && Number.isFinite(coreMm) && Math.abs(plateMm - coreMm) > 0.1
        ? { thicknessMm: plateMm, productName: coreLabel }
        : undefined;
      return [{
        pageId: block.page.pageId,
        constructionId: construction.constructionId,
        optionId: option.optionId,
        fieldKeys: ['kValue', 'totalThermalResistance'],
        ...(summary ? { summary } : {})
      }];
    });
    /**
     * 页里的 systemName 有时就是构造编号本身（「外墙A1-1」），前端拿它当标题，
     * 客户看到一串编号而不是自己选的系统名。用候选登记的体系名覆盖。
     */
    const nameFixes = new Map<string, string>();
    for (const candidate of candidates) {
      const code = strip(candidate.constructionCode);
      const name = String(candidate.systemName ?? "").trim();
      if (code && name) nameFixes.set(code, name);
    }
    const fixed = block.renderModel && nameFixes.size
      ? { ...block, renderModel: { ...block.renderModel, constructions: (block.renderModel.constructions ?? []).map(construction => {
        const code = strip(construction.constructionCode);
        const name = code ? nameFixes.get(code) : undefined;
        const current = String(construction.systemName ?? "").trim();
        const isCodeLike = !current || current === construction.constructionCode || /^(?:外墙|屋面)?[A-H]\d+-\d+$/i.test(current);
        return name && isCodeLike ? { ...construction, systemName: name } : construction;
      }) } }
      : block;
    /**
     * 旧 matches（页面自带的）和新算出的会累加，同一档出现两次高亮、条数虚高
     * （实测 4 页报了 8/6/8/6 条）。按 optionId 去重，保留一条。
     */
    const merged = [...fixed.matches, ...matches].filter((match, index, list) =>
      list.findIndex(item => item.constructionId === match.constructionId && item.optionId === match.optionId) === index);
    /**
     * 只渲染候选真正点名的那几个构造。
     * 分层页（如 I型VICP薄抹灰 页48）里同时排着 A1-1 和 A1-2 两组构造，
     * 全部渲染出来客户会看到「推荐了 A1-1 和 A1-2 两套」——
     * 但标准表指定这一体系只用 外墙A1-1（2026-12-01 客户指出，当量页没这问题，
     * 因为当量页每页只排一个构造）。
     */
    const wantedCodes = new Set(candidates.map(candidate => strip(candidate.constructionCode)).filter(Boolean));
    const pruned = fixed.renderModel && wantedCodes.size
      ? { ...fixed, renderModel: { ...fixed.renderModel, constructions: (fixed.renderModel.constructions ?? []).filter(construction => {
        const code = strip(construction.constructionCode);
        /** 编号取不到的构造保留（屋面页就是这种情况），有编号的必须命中候选 */
        return !code || wantedCodes.has(code);
      }) } }
      : fixed;
    return merged.length ? { ...pruned, matches: merged } : pruned;
  });
}
