/**
 * 采集用 HTML 解析：确定性的标题/正文/发布日期/链接抽取。
 * 发布日期只在页面存在明确证据时返回；不猜测、不用采集时间代替。
 */
import { isSameOrigin } from "./collection-net-guard.js";

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  middot: "·"
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITY_MAP[entity.toLowerCase()] ?? match;
  });
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<template[\s\S]*?<\/template>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|pre)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
}

function pickMainRegion(html: string, contentHint?: string | null): string {
  const hinted = contentHint ? extractHintedRegion(html, contentHint) : null;
  if (hinted && htmlToText(hinted).length > 200) return hinted;
  const article = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1];
  if (article && htmlToText(article).length > 200) return article;
  const main = /<main[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1];
  if (main && htmlToText(main).length > 200) return main;
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1];
  return body ?? html;
}

/**
 * 按 `#id` / `.class` 取出块级元素内容。
 * 不用 DOM 解析器，靠同名标签配对计数，容忍嵌套与属性里的引号。
 */
export function extractHintedRegion(html: string, hint: string): string | null {
  const match = /^([#.])([A-Za-z0-9_-]+)$/.exec(hint.trim());
  if (!match) return null;
  const [, kind, rawName] = match;
  const name = rawName ?? "";
  if (!name) return null;
  const isId = kind === "#";

  const tagPattern = /<(div|section|article|main|td|ul|table)\b[^>]*>/gi;
  let opening: RegExpExecArray | null = null;
  for (let item = tagPattern.exec(html); item; item = tagPattern.exec(html)) {
    const raw = item[0];
    if (isId) {
      const id = /\bid\s*=\s*["']([^"']*)["']/i.exec(raw)?.[1];
      if (id === name) {
        opening = item;
        break;
      }
    } else {
      const classes = /\bclass\s*=\s*["']([^"']*)["']/i.exec(raw)?.[1];
      if (classes && classes.split(/\s+/).includes(name)) {
        opening = item;
        break;
      }
    }
  }
  if (!opening) return null;

  const tagName = opening[1] ?? "";
  if (!tagName) return null;
  const start = opening.index;
  if (opening[0].endsWith("/>")) return opening[0];

  const closePattern = new RegExp(`<(/?)${tagName}\\b[^>]*>`, "gi");
  closePattern.lastIndex = start;
  let depth = 0;
  for (let item = closePattern.exec(html); item; item = closePattern.exec(html)) {
    if (item[1]) {
      depth -= 1;
      if (depth === 0) return html.slice(start, item.index + item[0].length);
    } else if (!item[0].endsWith("/>")) {
      depth += 1;
    }
  }
  return html.slice(start, Math.min(html.length, start + 200_000));
}

function stripChrome(html: string): string {
  return html
    .replace(/<(nav|header|footer|aside|form)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<div[^>]*(class|id)\s*=\s*["'][^"']*(nav|menu|footer|header|sidebar|breadcrumb|copyright)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, " ");
}

function metaContent(html: string, key: string): string | null {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)\\s*=\\s*["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`,
    "i"
  );
  const tag = pattern.exec(html)?.[0];
  if (!tag) return null;
  const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
  return content ? decodeEntities(content).trim() : null;
}

function elementText(html: string, opening: RegExpExecArray): string {
  const tagName = opening[1] ?? "";
  if (!tagName) return "";
  const end = html.toLowerCase().indexOf(`</${tagName.toLowerCase()}>`, opening.index);
  if (end < 0) return "";
  return htmlToText(html.slice(opening.index, end)).replace(/\s+/g, " ").trim();
}

const IN_PAGE_TITLE_CLASSES = /(article-title|art-title|detail-title|content-title|news-title)/i;
const TITLE_TAGS = "div|p|span|h1|h2|h3";

/**
 * 页面内标题兜底。
 *
 * 政务站点的 `<title>` 常是站点名（如「安徽省公共资源交易监管网」），
 * 真正的公告标题在 `#title` / `.article-title` 里，所以这级必须排在 `<title>` 之前。
 */
function extractInPageTitle(html: string): string | null {
  const byId = new RegExp(
    `<(${TITLE_TAGS})\\b[^>]*\\bid\\s*=\\s*["']title["'][^>]*>`,
    "gi"
  ).exec(html);
  if (byId) {
    const text = elementText(html, byId);
    if (text.length >= 4 && text.length <= 200) return text;
  }
  const byClass = new RegExp(
    `<(${TITLE_TAGS})\\b[^>]*\\bclass\\s*=\\s*["'][^"']*${IN_PAGE_TITLE_CLASSES.source}[^"']*["'][^>]*>`,
    "gi"
  ).exec(html);
  if (byClass) {
    const text = elementText(html, byClass);
    if (text.length >= 4 && text.length <= 200) return text;
  }
  return null;
}

const LABELED_DATE = /(?:发布(?:时间|日期)|公告时间|公示时间|开标时间|成文日期|发文日期)[：:]\s*([0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}(?:\s+[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)?)/;

const PLAUSIBLE_MIN = Date.UTC(1990, 0, 1);

export function normalizePublishedDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!/^\d{4}-\d{2}(-\d{2})?([T\s]\d{2}:\d{2}(:\d{2})?)?/.test(value)) return null;
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(parsed.getTime())) return null;
  const time = parsed.getTime();
  if (time < PLAUSIBLE_MIN) return null;
  if (time > Date.now() + 24 * 60 * 60 * 1000) return null;
  return parsed;
}

function extractPublishedAt(html: string): { publishedAt: Date | null; evidence: string | null } {
  const candidates: Array<{ raw: string | null; evidence: string }> = [
    { raw: metaContent(html, "article:published_time"), evidence: "meta:article:published_time" },
    { raw: metaContent(html, "og:published_time"), evidence: "meta:og:published_time" },
    { raw: metaContent(html, "pubdate"), evidence: "meta:pubdate" },
    { raw: metaContent(html, "publishdate"), evidence: "meta:publishdate" },
    { raw: metaContent(html, "publish_date"), evidence: "meta:publish_date" },
    { raw: metaContent(html, "date"), evidence: "meta:date" },
    { raw: metaContent(html, "dc.date"), evidence: "meta:dc.date" },
    { raw: /<time[^>]+datetime\s*=\s*["']([^"']+)["']/i.exec(html)?.[1] ?? null, evidence: "time[datetime]" }
  ];
  for (const candidate of candidates) {
    const parsed = normalizePublishedDate(candidate.raw);
    if (parsed) return { publishedAt: parsed, evidence: candidate.evidence };
  }
  // 政务站点常把时间写成「公告时间：2026-10-30 16:08:37」的纯文本，没有 meta/time
  const labeled = LABELED_DATE.exec(htmlToText(html))?.[1]?.replace(/\//g, "-") ?? null;
  const labeledParsed = normalizePublishedDate(labeled);
  if (labeledParsed) return { publishedAt: labeledParsed, evidence: "label:公告时间" };
  const ld = /"datePublished"\s*:\s*"([^"]+)"/i.exec(html)?.[1];
  const ldParsed = normalizePublishedDate(ld);
  if (ldParsed) return { publishedAt: ldParsed, evidence: "ld+json:datePublished" };
  return { publishedAt: null, evidence: null };
}

function extractLinks(html: string, baseUrl: string): string[] {
  const hrefs = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)].map((item) => item[1] ?? "");
  const unique = new Set<string>();
  for (const href of hrefs) {
    const raw = href.trim();
    if (!raw || raw.startsWith("#") || /^(javascript|mailto|tel|data):/i.test(raw)) continue;
    try {
      const url = new URL(raw, baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      url.hash = "";
      unique.add(url.toString());
    } catch {
      // 忽略无法解析的链接
    }
  }
  return [...unique];
}

export type ExtractedPage = {
  title: string;
  text: string;
  links: string[];
  canonicalUrl: string | null;
  publishedAt: Date | null;
  publishedEvidence: string | null;
  /** 锚文本占正文比例：接近 1 说明是链接列表页，不应作为内容记录入库 */
  anchorRatio: number;
};

export function extractPage(
  html: string,
  baseUrl: string,
  options: { contentHint?: string | null } = {}
): ExtractedPage {
  const titleRaw = metaContent(html, "og:title")
    ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]
    ?? extractInPageTitle(html)
    ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
    ?? "";
  const title = decodeEntities(titleRaw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 240) || "未命名页面";
  const region = stripChrome(pickMainRegion(html, options.contentHint));
  const text = htmlToText(region).slice(0, 200_000);
  const canonicalRaw = /<link[^>]+rel\s*=\s*["']canonical["'][^>]*>/i.exec(html)?.[0];
  const canonicalHref = canonicalRaw ? /href\s*=\s*["']([^"']+)["']/i.exec(canonicalRaw)?.[1] : null;
  let canonicalUrl: string | null = null;
  if (canonicalHref) {
    try {
      const candidate = new URL(canonicalHref, baseUrl);
      if (isSameOrigin(baseUrl, candidate)) canonicalUrl = candidate.toString();
    } catch {
      canonicalUrl = null;
    }
  }
  const { publishedAt, evidence } = extractPublishedAt(html);
  const anchorTextLength = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]
    .reduce((total, match) => total + decodeEntities((match[1] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, "").length, 0);
  const plainLength = text.replace(/\s+/g, "").length;
  const anchorRatio = plainLength === 0 ? 1 : Math.min(1, anchorTextLength / plainLength);
  return {
    title,
    text,
    links: extractLinks(html, baseUrl),
    canonicalUrl,
    publishedAt,
    publishedEvidence: evidence,
    anchorRatio
  };
}

export function buildExcerpt(text: string, maxLength = 300): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength)}…`;
}
