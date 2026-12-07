import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  aiMessages,
  constructionSchemes,
  insulationSystems,
  knowledgeDocuments,
  knowledgeDocumentVersions,
  knowledgePages
} from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { readPageRecognitionMeta } from "../../shared/page-recognition.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";

/**
 * 无标题页批量补标题（2026-11）。
 *
 * 背景：参考页顶部的「系统名」完全来自 knowledge_pages.page_title。
 * 识别时漏了页标题，客户在推荐表上就只看到「外墙D4-1 / 外墙D4-2」这种构造编号，
 * 不知道这是哪一套体系的选用表。
 *
 * 这里做两件事：
 * 1. 把**当前发布版本**里所有没标题、但已经有确认结构化数据的页列出来，并给出候选标题：
 *    首选是页面原文首行的表标题（最可靠），备选是按构造编号/体系类型反查出来的体系名；
 * 2. 人工确认后写回 page_title（顺带把确认数据里的 pageTitle 补成体系名，
 *    让推荐表「系统名称」也能显示出来），并回填历史消息里已经存下来的参考页标题。
 *
 * 注意：发布版本的正文/热工数据仍然锁死；这里只允许改「展示标题」这一个字段。
 */

export type PageTitleSuggestionSource = "PAGE_TEXT" | "SYSTEM_MATCH";

export interface PageTitleSuggestion {
  title: string;
  /** 括号里的体系名，写回 confirmedStructuredData.pageTitle 用 */
  systemName: string | null;
  source: PageTitleSuggestionSource;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  reason: string;
}

export interface MissingTitlePage {
  pageId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  physicalPageNumber: number;
  pageLabel: string | null;
  constructionCodes: string[];
  specClass: string | null;
  applicationPart: "WALL" | "ROOF" | null;
  parsedTitle: string | null;
  suggestions: PageTitleSuggestion[];
  /** 默认填入输入框的值：优先原文标题 */
  defaultTitle: string;
}

const ROMAN_MAP: Record<string, string> = {
  "Ⅰ": "I", "Ⅱ": "II", "Ⅲ": "III", "Ⅳ": "IV", "Ⅴ": "V",
  "ⅰ": "I", "ⅱ": "II", "ⅲ": "III", "ⅳ": "IV",
  "①": "I", "②": "II", "③": "III"
};

/** 构造编号归一：全角转半角、去「外墙/内墙/屋面」前缀、= 当 -、去空格、大写 */
export function normalizeConstructionCode(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/^(外墙|内墙|屋面|外墙内)/, "")
    .replace(/[=＝—–]/g, "-")
    .toUpperCase();
}

/** 体系类型罗马数字归一：Ⅱ → II */
export function normalizeSpecClass(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.replace(/\s+/g, "");
  const mapped = [...raw].map(char => ROMAN_MAP[char] ?? char).join("");
  const match = mapped.match(/(IV|III|II|I)/i);
  return match ? match[1]!.toUpperCase() : null;
}

/** 只修常见的 OCR 字符错，不改客户能看懂的写法 */
export function tidyTitleText(value: string): string {
  return value
    .replace(/VIPC/g, "VICP")
    .replace(/\s+/g, "")
    .replace(/^建筑(外墙|屋面)热工计算参考选用表[(（]/, match => `${match.slice(0, -1)}（`)
    .replace(/[)）]$/, "）")
    .trim();
}

/** 从页面原文里抠表标题：原文首行通常就是「建筑外墙热工计算参考选用表（…系统）」 */
export function titleFromPageText(text: string | null | undefined): { title: string; systemName: string } | null {
  if (!text) return null;
  const match = text.match(/建筑(外墙|屋面)\s*热工计算参考选用表\s*[（(]\s*([^（）()\n]{2,80}?)\s*[）)]/);
  if (!match) return null;
  const part = match[1] === "屋面" ? "屋面" : "外墙";
  const systemName = tidyTitleText(match[2]!);
  if (!systemName) return null;
  return { title: `建筑${part}热工计算参考选用表（${systemName}）`, systemName };
}

/** 标题括号里的体系名 */
export function systemNameFromTitle(title: string): string | null {
  const match = title.match(/[（(]\s*([^（）()]{2,80}?)\s*[）)]\s*$/);
  return match ? match[1]!.trim() : null;
}

export interface SystemCodeOption {
  systemName: string;
  codes: string[];
}

interface PageSignals {
  codes: string[];
  specClass: string | null;
  applicationPart: "WALL" | "ROOF" | null;
  parsedText: string | null;
  parsedTitle: string | null;
}

/** 从确认数据 + 原文里提取「这页可能是哪套体系」所需的线索 */
export function collectPageSignals(input: {
  systems: Array<{ constructionCode?: string | null; systemName?: string | null; specClass?: string | null; applicationPart?: string | null }>;
  parsedText?: string | null;
}): PageSignals {
  const codes = new Set<string>();
  for (const system of input.systems) {
    for (const raw of [system.constructionCode, system.systemName]) {
      if (!raw) continue;
      const direct = normalizeConstructionCode(raw);
      if (/^[A-Z]\d*-\d+$/.test(direct)) codes.add(direct);
      for (const hit of raw.matchAll(/([A-Za-z]\d*\s*[-–—=＝]\s*\d+)/g)) {
        codes.add(normalizeConstructionCode(hit[1]!));
      }
    }
  }
  const specClass = input.systems.map(system => normalizeSpecClass(system.specClass ?? system.systemName)).find(Boolean) ?? null;
  const parts = input.systems.map(system => {
    if (system.applicationPart === "ROOF") return "ROOF" as const;
    if (system.applicationPart === "WALL") return "WALL" as const;
    if (system.systemName && /屋面/.test(system.systemName)) return "ROOF" as const;
    return null;
  });
  const parsed = titleFromPageText(input.parsedText);
  const applicationPart = parts.find(part => part === "ROOF")
    ?? parts.find(part => part === "WALL")
    ?? (parsed ? (parsed.title.startsWith("建筑屋面") ? "ROOF" : "WALL") : null);
  return {
    codes: [...codes],
    specClass,
    applicationPart,
    parsedText: input.parsedText ?? null,
    parsedTitle: parsed?.title ?? null
  };
}

/** 体系名比对用的归一：罗马数字写法、VIPC 错字、空格都不算差异 */
export function systemNameKey(value: string): string {
  return tidyTitleText(value)
    .replace(/[ⅠⅡⅢⅣⅤ]/g, char => ROMAN_MAP[char] ?? char)
    .replace(/[\s（）()]/g, "")
    .toUpperCase();
}

/** 候选标题排序：构造编号对得上的优先，其次体系类型、应用部位 */
export function buildTitleSuggestions(signals: PageSignals, options: readonly SystemCodeOption[]): PageTitleSuggestion[] {
  const suggestions: PageTitleSuggestion[] = [];
  const parsed = titleFromPageText(signals.parsedText);
  if (parsed) {
    suggestions.push({
      title: parsed.title,
      systemName: parsed.systemName,
      source: "PAGE_TEXT",
      confidence: "HIGH",
      reason: "页面原文首行就是该表的标题"
    });
  }
  const pageCodes = new Set(signals.codes);
  const scored = options.map(option => {
    const codes = new Set(option.codes.map(normalizeConstructionCode));
    const matchedCodes = [...pageCodes].filter(code => codes.has(code));
    const optionClass = normalizeSpecClass(option.systemName);
    const optionPart = /屋面/.test(option.systemName) ? "ROOF" : "WALL";
    const partMatched = !signals.applicationPart || optionPart === signals.applicationPart;
    const classMatched = !signals.specClass || optionClass === signals.specClass;
    const score = matchedCodes.length * 10
      + (signals.specClass && optionClass === signals.specClass ? 6 : 0)
      + (signals.applicationPart && optionPart === signals.applicationPart ? 3 : 0);
    return { option, matchedCodes, optionPart, partMatched, classMatched, score };
  });
  /**
   * 页里有构造编号时只保留「编号对得上」的体系；一条都对不上才退回按类型/部位匹配，
   * 否则一页会冒出好几套八竿子打不着的体系，反而更难判断。
   */
  const hasCodeMatch = scored.some(item => item.matchedCodes.length > 0);
  const codeCandidates = scored.filter(item => item.matchedCodes.length > 0);
  // 编号对上但体系类型（I/II/III 型）对不上，通常是同编号跨体系重号，不能和正确候选并排
  const classConsistent = codeCandidates.filter(item => item.classMatched);
  const candidates = (hasCodeMatch
    ? (classConsistent.length ? classConsistent : codeCandidates)
    : scored.filter(item => item.score >= 6 && item.partMatched && item.classMatched))
    .sort((a, b) => b.score - a.score || a.option.systemName.localeCompare(b.option.systemName));
  // 「Ⅱ型」和「II型」是同一套体系，不能当两个候选并排给
  const seen = new Set(suggestions.flatMap(item => item.systemName ? [systemNameKey(item.systemName)] : []));
  for (const item of candidates.slice(0, 3)) {
    const key = systemNameKey(item.option.systemName);
    if (seen.has(key)) continue;
    seen.add(key);
    const part = /屋面/.test(item.option.systemName) ? "屋面" : "外墙";
    const full = item.matchedCodes.length === pageCodes.size && pageCodes.size > 0;
    suggestions.push({
      title: `建筑${part}热工计算参考选用表（${item.option.systemName}）`,
      systemName: item.option.systemName,
      source: "SYSTEM_MATCH",
      confidence: full ? "MEDIUM" : "LOW",
      reason: item.matchedCodes.length
        ? `构造编号 ${item.matchedCodes.join("、")} 对应这套体系`
        : `按体系类型${signals.specClass ? `（${signals.specClass}型）` : ""}与${part}匹配`
    });
  }
  return suggestions;
}

async function loadSystemCodeOptions(app: FastifyInstance): Promise<SystemCodeOption[]> {
  const rows = await app.db.select({ systemName: insulationSystems.name, code: constructionSchemes.schemeCode })
    .from(constructionSchemes)
    .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
    .where(and(
      or(eq(constructionSchemes.status, "PUBLISHED"), eq(constructionSchemes.status, "APPROVED")),
      or(eq(insulationSystems.status, "PUBLISHED"), eq(insulationSystems.status, "APPROVED"))
    ));
  const grouped = new Map<string, Set<string>>();
  for (const row of rows) {
    const bucket = grouped.get(row.systemName) ?? new Set<string>();
    bucket.add(row.code);
    grouped.set(row.systemName, bucket);
  }
  return [...grouped.entries()].map(([systemName, codes]) => ({ systemName, codes: [...codes] }));
}

/** 列出当前发布版本里「有确认数据但没有页标题」的页，并附候选标题 */
export async function listPagesMissingTitle(app: FastifyInstance): Promise<{ items: MissingTitlePage[]; total: number }> {
  const rows = await app.db.select({
    pageId: knowledgePages.id,
    documentId: knowledgeDocuments.id,
    documentTitle: knowledgeDocuments.title,
    versionId: knowledgePages.versionId,
    physicalPageNumber: knowledgePages.physicalPageNumber,
    pageLabel: knowledgePages.pageLabel,
    parsedText: knowledgePages.parsedText,
    metadata: knowledgePages.metadata
  })
    .from(knowledgePages)
    .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, knowledgePages.documentId))
    .innerJoin(knowledgeDocumentVersions, and(
      eq(knowledgeDocumentVersions.id, knowledgePages.versionId),
      eq(knowledgeDocumentVersions.documentId, knowledgePages.documentId)
    ))
    .where(and(
      or(isNull(knowledgePages.pageTitle), eq(knowledgePages.pageTitle, "")),
      eq(knowledgeDocumentVersions.status, "PUBLISHED"),
      eq(knowledgeDocuments.currentVersionId, knowledgePages.versionId),
      eq(knowledgeDocuments.status, "ACTIVE"),
      isNull(knowledgeDocuments.deletedAt),
      sql`${knowledgePages.metadata}->'confirmedStructuredData' is not null`
    ))
    .orderBy(asc(knowledgeDocuments.title), asc(knowledgePages.physicalPageNumber));
  const options = await loadSystemCodeOptions(app);
  const items = rows.flatMap<MissingTitlePage>(row => {
    const data = readPageRecognitionMeta(row.metadata as Record<string, unknown> | null).confirmedStructuredData;
    if (!data) return [];
    const signals = collectPageSignals({ systems: data.systems ?? [], parsedText: row.parsedText });
    const suggestions = buildTitleSuggestions(signals, options);
    return [{
      pageId: row.pageId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      versionId: row.versionId,
      physicalPageNumber: row.physicalPageNumber,
      pageLabel: row.pageLabel,
      constructionCodes: signals.codes,
      specClass: signals.specClass,
      applicationPart: signals.applicationPart,
      parsedTitle: signals.parsedTitle,
      suggestions,
      defaultTitle: suggestions[0]?.title ?? ""
    }];
  }).filter(item => item.defaultTitle || item.suggestions.length > 0);
  return { items, total: items.length };
}

export interface PageTitleFillItem {
  pageId: string;
  title: string;
  /** 不传则从标题括号里取 */
  systemName?: string | null;
}

export interface PageTitleFillResult {
  updated: number;
  items: Array<{ pageId: string; title: string; systemName: string | null; affectedMessages: number }>;
  skipped: Array<{ pageId: string; reason: string }>;
}

/**
 * 回填历史消息里已经存下来的参考页标题。
 * 不改任何数值/匹配结果，只把 renderModel.pageTitle 换成当前页标题，
 * 否则客户翻历史记录，看到的还是「外墙D4-1 / 外墙D4-2」。
 *
 * 注意落库格式有两代：`storeReferencePageBlocks` 存的是**平铺**结构（pageId 在顶层），
 * 早期数据里也有 `{ page: { pageId } }` 的嵌套形态，两种都要认。
 */
async function backfillStoredReferenceTitles(app: FastifyInstance, titles: ReadonlyMap<string, string>): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!titles.size) return counts;
  // 消息量级只有几百条，整表扫比给 jsonb 数组写包含查询更稳（两种结构都能覆盖）
  const rows = await app.db.select({ id: aiMessages.id, metadata: aiMessages.metadata }).from(aiMessages);
  for (const row of rows) {
    const metadata = row.metadata as Record<string, unknown> | null;
    const blocks = metadata?.referencePages;
    if (!Array.isArray(blocks) || !blocks.length) continue;
    const touched = new Set<string>();
    const next = blocks.map(block => {
      if (!block || typeof block !== "object") return block;
      const record = block as Record<string, unknown>;
      const nested = record.page as Record<string, unknown> | undefined;
      const pageId = (typeof record.pageId === "string" ? record.pageId : undefined)
        ?? (typeof nested?.pageId === "string" ? nested.pageId : undefined);
      const title = pageId ? titles.get(pageId) : undefined;
      if (!pageId || !title) return block;
      const model = record.renderModel as Record<string, unknown> | undefined;
      if (!model || typeof model !== "object" || model.pageTitle === title) return block;
      touched.add(pageId);
      return { ...record, renderModel: { ...model, pageTitle: title } };
    });
    if (!touched.size) continue;
    await app.db.update(aiMessages).set({ metadata: { ...metadata, referencePages: next } }).where(eq(aiMessages.id, row.id));
    for (const pageId of touched) counts.set(pageId, (counts.get(pageId) ?? 0) + 1);
  }
  return counts;
}

/**
 * 人工确认后写标题。
 * 只动「展示标题」和确认数据里的 pageTitle（体系名），不碰任何热工数值；
 * 发布版本不再走 assertKnowledgeVersionEditable 的草稿守卫，但会逐页写审计。
 */
export async function applyPageTitleFills(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  items: readonly PageTitleFillItem[]
): Promise<PageTitleFillResult> {
  const unique = new Map<string, PageTitleFillItem>();
  for (const item of items) unique.set(item.pageId, item);
  const pageIds = [...unique.keys()];
  const result: PageTitleFillResult = { updated: 0, items: [], skipped: [] };
  if (!pageIds.length) return result;
  const pages = await app.db.select().from(knowledgePages).where(inArray(knowledgePages.id, pageIds));
  const byId = new Map(pages.map(page => [page.id, page]));
  for (const pageId of pageIds) {
    const page = byId.get(pageId);
    const item = unique.get(pageId)!;
    if (!page) {
      result.skipped.push({ pageId, reason: "页面不存在" });
      continue;
    }
    const title = item.title.trim();
    if (!title) {
      result.skipped.push({ pageId, reason: "标题为空" });
      continue;
    }
    if (title.length > 255) {
      result.skipped.push({ pageId, reason: "标题超过 255 个字符" });
      continue;
    }
    const systemName = (item.systemName ?? systemNameFromTitle(title) ?? null)?.trim() || null;
    const [updated] = await app.db.update(knowledgePages).set({ pageTitle: title })
      .where(eq(knowledgePages.id, pageId)).returning();
    if (!updated) {
      result.skipped.push({ pageId, reason: "写入失败" });
      continue;
    }
    const metadata = (page.metadata ?? {}) as Record<string, unknown>;
    const confirmed = metadata.confirmedStructuredData as Record<string, unknown> | undefined;
    if (systemName && confirmed && typeof confirmed === "object") {
      await app.db.update(knowledgePages).set({
        metadata: { ...metadata, confirmedStructuredData: { ...confirmed, pageTitle: systemName } }
      }).where(eq(knowledgePages.id, pageId));
    }
    await writeAuditLog({
      db: app.db, request, actor,
      action: "knowledge.page_title_filled",
      targetType: "knowledge_document_version",
      targetId: page.versionId,
      beforeJson: { physicalPageNumber: page.physicalPageNumber, pageTitle: page.pageTitle },
      afterJson: { physicalPageNumber: page.physicalPageNumber, pageTitle: title, systemName }
    });
    result.updated += 1;
    result.items.push({ pageId, title, systemName, affectedMessages: 0 });
  }
  // 历史消息只有一次整表扫描，按 pageId 把条数分回去
  const counts = await backfillStoredReferenceTitles(app, new Map(result.items.map(item => [item.pageId, item.title])));
  for (const item of result.items) item.affectedMessages = counts.get(item.pageId) ?? 0;
  return result;
}

/** 单页回填（页面详情里改了标题也能复用） */
export async function backfillReferenceTitlesForPages(
  app: FastifyInstance,
  pages: ReadonlyArray<{ id: string; pageTitle: string | null }>
): Promise<number> {
  const titles = new Map(pages.filter(page => page.pageTitle).map(page => [page.id, page.pageTitle!]));
  const counts = await backfillStoredReferenceTitles(app, titles);
  return [...counts.values()].reduce((sum, value) => sum + value, 0);
}
