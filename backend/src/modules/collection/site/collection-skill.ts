/**
 * 受控 Markdown Skill 解析：只做确定性文本解读，绝不执行其中的任何代码。
 * 解析结果只影响「抓哪些页面、命中哪些关键词、忽略哪些内容」三类判断，
 * 不改变固定的实体字段、不生成查询、不拼接 SQL。
 */
export type ParsedCollectionSkill = {
  keywords: string[];
  /**
   * 标注词：不参与「是否入库」的判断，只在命中时写入记录的 keywordsJson。
   * 用于「有的详情页有、有的没有」的字段词（如 土地位置 / 土地用途）。
   */
  labelKeywords: string[];
  includePatterns: string[];
  ignorePatterns: string[];
  fields: string[];
  /** 分页地址模板，必须含 {page} 占位符；为空表示不翻页 */
  paginationTemplate: string | null;
  /** 最多翻多少页（含第 1 页以外的页数），未声明分页时为 0 */
  maxListPages: number;
  /** 正文容器提示：#id 或 .class，为空时按 article/main/body 回退 */
  contentHint: string | null;
  codeFenceLanguages: string[];
  warnings: string[];
};

const KEYWORD_HEADINGS = /(关键词|关键字|keyword|terms?)/i;
const LABEL_HEADINGS = /(标注|标签|annotation|labels?)/i;
const INCLUDE_HEADINGS = /(抓取|页面范围|采集范围|抓哪些|范围|pages?|scope)/i;
const IGNORE_HEADINGS = /(忽略|排除|不抓|不要|ignore|exclude|skip)/i;
const FIELD_HEADINGS = /(字段|提取|field|extract)/i;
const PAGINATION_HEADINGS = /(分页|翻页|列表分页|pagination)/i;
const PAGE_COUNT_HEADINGS = /(页数|翻页数|最多页数|maxlistpages)/i;
const CONTENT_HEADINGS = /(正文|正文容器|内容容器|contentselector)/i;

const MAX_KEYWORDS = 40;
const MAX_PATTERNS = 40;
const MAX_LIST_PAGES = 50;

function stripMarkdownToken(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]|\d+[.)])\s*/, "")
    .replace(/`/g, "")
    .replace(/\*\*/g, "")
    .replace(/^["'“”‘’]|["'“”‘’]$/g, "")
    .trim();
}

function splitTokens(text: string): string[] {
  return text
    .split(/[、,，;；|]+|\s{2,}/)
    .map(stripMarkdownToken)
    .map((item) => item.replace(/^[-–—:：]+|[-–—:：]+$/g, "").trim())
    .filter((item) => item.length > 0 && item.length <= 120);
}

function collectFenceLanguages(markdown: string): string[] {
  const languages = new Set<string>();
  for (const match of markdown.matchAll(/```([a-zA-Z0-9_+-]*)/g)) {
    const lang = (match[1] ?? "").toLowerCase();
    if (lang) languages.add(lang);
  }
  return [...languages];
}

export function parseCollectionSkill(markdown: string): ParsedCollectionSkill {
  const text = (markdown ?? "").replace(/\r\n?/g, "\n");
  const keywords = new Set<string>();
  const labelKeywords = new Set<string>();
  const includePatterns = new Set<string>();
  const ignorePatterns = new Set<string>();
  const fields = new Set<string>();
  let paginationTemplate: string | null = null;
  let declaredPageCount = 0;
  let contentHint: string | null = null;
  let section:
    | "none"
    | "keyword"
    | "label"
    | "include"
    | "ignore"
    | "field"
    | "pagination"
    | "pageCount"
    | "content" = "none";

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Markdown 标题必须有空格分隔，否则 `#crgg` 这类正文容器会被误当成标题
    const heading = /^#{1,6}\s+(.+)$/.exec(trimmed)?.[1];
    if (heading) {
      if (IGNORE_HEADINGS.test(heading)) section = "ignore";
      else if (KEYWORD_HEADINGS.test(heading)) section = "keyword";
      else if (LABEL_HEADINGS.test(heading)) section = "label";
      else if (PAGINATION_HEADINGS.test(heading)) section = "pagination";
      else if (PAGE_COUNT_HEADINGS.test(heading)) section = "pageCount";
      else if (CONTENT_HEADINGS.test(heading)) section = "content";
      else if (FIELD_HEADINGS.test(heading)) section = "field";
      else if (INCLUDE_HEADINGS.test(heading)) section = "include";
      else section = "none";
      continue;
    }
    // 行内声明：关键词：A、B / 分页：/list?page={page} / 页数：3 / 正文：#content
    const inline = /^([^：:]{2,20})[：:]\s*(.+)$/.exec(trimmed);
    if (inline) {
      const label = inline[1] ?? "";
      const values = (inline[2] ?? "").trim();
      if (IGNORE_HEADINGS.test(label)) {
        for (const token of splitTokens(values)) ignorePatterns.add(token);
        continue;
      }
      if (KEYWORD_HEADINGS.test(label)) {
        for (const token of splitTokens(values)) keywords.add(token);
        continue;
      }
      if (LABEL_HEADINGS.test(label)) {
        for (const token of splitTokens(values)) labelKeywords.add(token);
        continue;
      }
      if (PAGINATION_HEADINGS.test(label)) {
        paginationTemplate = values.slice(0, 500) || null;
        continue;
      }
      if (PAGE_COUNT_HEADINGS.test(label)) {
        declaredPageCount = Number.parseInt(values, 10);
        continue;
      }
      if (CONTENT_HEADINGS.test(label)) {
        contentHint = values.slice(0, 120) || null;
        continue;
      }
      if (INCLUDE_HEADINGS.test(label)) {
        for (const token of splitTokens(values)) includePatterns.add(token);
        continue;
      }
      if (FIELD_HEADINGS.test(label)) {
        for (const token of splitTokens(values)) fields.add(token);
        continue;
      }
    }
    const tokens = splitTokens(trimmed);
    if (section === "keyword") tokens.forEach((token) => keywords.add(token));
    else if (section === "label") tokens.forEach((token) => labelKeywords.add(token));
    else if (section === "include") tokens.forEach((token) => includePatterns.add(token));
    else if (section === "ignore") tokens.forEach((token) => ignorePatterns.add(token));
    else if (section === "field") tokens.forEach((token) => fields.add(token));
    else if (section === "pagination" && !paginationTemplate) {
      paginationTemplate = trimmed.slice(0, 500);
    }
    else if (section === "pageCount") {
      declaredPageCount = Number.parseInt(tokens[0] ?? "", 10);
    }
    else if (section === "content" && !contentHint) {
      contentHint = trimmed.slice(0, 120);
    }
  }

  const warnings: string[] = [];
  if (text.trim().length === 0) warnings.push("Skill 内容为空，将只按起始页同源链接抓取");
  const codeFenceLanguages = collectFenceLanguages(text);
  if (codeFenceLanguages.length > 0) {
    warnings.push(`Skill 含代码块（${codeFenceLanguages.join("/")}），系统只把它当作说明文本，不会执行`);
  }
  if (keywords.size === 0) warnings.push("未解析到关键词，相关页判断将退化为「同源 HTML 页面即采集」");
  if (ignorePatterns.size === 0) warnings.push("未配置忽略规则");

  // 分页必须有 {page} 占位符，否则无法确定翻页地址；页数只在上限内生效
  if (paginationTemplate && !paginationTemplate.includes("{page}")) {
    warnings.push("分页地址缺少 {page} 占位符，已忽略分页");
    paginationTemplate = null;
  }
  if (!paginationTemplate && declaredPageCount > 0) {
    warnings.push("声明了页数但没有分页地址，已忽略页数");
  }
  const maxListPages = paginationTemplate
    ? Math.min(Math.max(Number.isFinite(declaredPageCount) && declaredPageCount > 0 ? declaredPageCount : 3, 1), MAX_LIST_PAGES)
    : 0;
  if (contentHint && !/^[#.][A-Za-z0-9_-]+$/.test(contentHint)) {
    warnings.push("正文容器只支持 #id 或 .class 写法，已忽略");
    contentHint = null;
  }

  return {
    keywords: [...keywords].slice(0, MAX_KEYWORDS),
    labelKeywords: [...labelKeywords].slice(0, MAX_KEYWORDS),
    includePatterns: [...includePatterns].slice(0, MAX_PATTERNS),
    ignorePatterns: [...ignorePatterns].slice(0, MAX_PATTERNS),
    fields: [...fields].slice(0, MAX_PATTERNS),
    paginationTemplate,
    maxListPages,
    contentHint,
    codeFenceLanguages,
    warnings
  };
}

function patternToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(escaped, "i");
}

export function matchesAnyPattern(value: string, patterns: string[]): boolean {
  return patterns.some((pattern) => pattern.length > 0 && patternToRegExp(pattern).test(value));
}

/** 命中的关键词（大小写不敏感、整词包含），保持配置顺序 */
export function matchKeywordHits(text: string, keywords: string[]): string[] {
  const haystack = text.toLowerCase();
  return keywords.filter((keyword) => keyword.length > 0 && haystack.includes(keyword.toLowerCase()));
}

export type RelevanceInput = {
  url: string;
  title: string;
  text: string;
  skill: ParsedCollectionSkill;
  /** 锚文本占比：>0.6 视为列表/索引页，只继续发现链接，不作为记录入库 */
  anchorRatio?: number;
};

/**
 * 相关页判断：忽略规则优先；命中关键词或包含模式即相关；
 * 技能未给关键词/模式时，同源 HTML 页面默认入库（仍受页数/字节限制）。
 */
export function evaluateRelevance(input: RelevanceInput): { relevant: boolean; hits: string[]; reason: string } {
  const haystack = `${input.title}\n${input.text}`;
  const hits = matchKeywordHits(haystack, input.skill.keywords);
  const includeHit = input.skill.includePatterns.some((pattern) => matchesAnyPattern(input.url, [pattern]));
  const hasRules = input.skill.keywords.length > 0 || input.skill.includePatterns.length > 0;
  const linkListPage = (input.anchorRatio ?? 0) > 0.6;
  // 栏目索引/分页页：锚文本占比高且正文很短 → 只继续发现链接，即使命中路径规则也不入库
  if (linkListPage && input.text.length < 1200) {
    return { relevant: false, hits, reason: "LINK_LIST_PAGE" };
  }
  // 「抓取页面」是硬边界：声明了范围就只收范围内的页面，关键词只用于命中标注
  if (input.skill.includePatterns.length > 0 && !includeHit) {
    return { relevant: false, hits, reason: "OUT_OF_SCOPE" };
  }
  if (includeHit) return { relevant: true, hits, reason: "PATH_HIT" };
  if (linkListPage) return { relevant: false, hits, reason: "LINK_LIST_PAGE" };
  if (!hasRules) return { relevant: true, hits, reason: "SKILL_NO_RULE" };
  if (hits.length > 0) return { relevant: true, hits, reason: "KEYWORD_HIT" };
  return { relevant: false, hits, reason: "NO_MATCH" };
}
