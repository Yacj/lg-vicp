/**
 * 网站采集可达性探针（只读、单页、遵守 robots）：
 * 用于给 B 端挑选真实站点并验证 Skill 是否匹配当前抽取能力。
 * 用法：npx tsx scripts/collection-site-probe.ts https://example.com/
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { buildExcerpt, extractPage } from "../src/modules/collection/site/collection-html.js";
import {
  assertAllowedUrl,
  isHtmlContentType,
  isSameOrigin,
  resolveTarget,
  safeFetch
} from "../src/modules/collection/site/collection-net-guard.js";
import { isAllowedByRobots, parseRobotsTxt } from "../src/modules/collection/site/collection-robots.js";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error("请传入至少一个 URL");
  process.exit(2);
}

for (const raw of urls) {
  const started = Date.now();
  const out: Record<string, unknown> = { url: raw };
  try {
    const url = assertAllowedUrl(raw);
    const target = await resolveTarget(url);
    out.ip = `${target.address}/${target.family}`;

    const robotsRes = await safeFetch(`${url.origin}/robots.txt`, { timeoutMs: 8000, maxBytes: 64 * 1024, accept: "text/plain" });
    const robots = robotsRes.status < 400
      ? parseRobotsTxt(robotsRes.body.toString("utf8"), process.env.COLLECTION_SITE_USER_AGENT ?? "lg-vicp-collector/1.0")
      : { fetched: false, allow: [], disallow: [], crawlDelayMs: null, note: `HTTP ${robotsRes.status}` };
    out.robots = {
      status: robotsRes.status,
      note: robots.note,
      crawlDelayMs: robots.crawlDelayMs,
      pageAllowed: isAllowedByRobots(robots as never, `${url.pathname}${url.search}`),
      disallowSample: (robots as { disallow?: string[] }).disallow?.slice(0, 6) ?? [],
      allowSample: (robots as { allow?: string[] }).allow?.slice(0, 4) ?? []
    };

    const page = await safeFetch(url.toString(), { timeoutMs: 15000, maxBytes: 2 * 1024 * 1024 });
    out.http = { status: page.status, contentType: page.contentType, bytes: page.body.length, truncated: page.truncated };
    if (!isHtmlContentType(page.contentType)) {
      out.verdict = "NON_HTML";
      console.log(JSON.stringify(out, null, 2));
      continue;
    }
    const extracted = extractPage(page.body.toString("utf8"), page.finalUrl);
    const sameOriginLinks = extracted.links.filter((link) => isSameOrigin(page.finalUrl, link));
    out.page = {
      title: extracted.title,
      publishedAt: extracted.publishedAt,
      publishedEvidence: extracted.publishedEvidence,
      textLength: extracted.text.length,
      anchorRatio: Number(extracted.anchorRatio.toFixed(3)),
      linksTotal: extracted.links.length,
      linksSameOrigin: sameOriginLinks.length,
      linkSamples: sameOriginLinks.slice(0, 8),
      excerpt: buildExcerpt(extracted.text, 160),
      contentHash: createHash("sha256").update(extracted.text).digest("hex").slice(0, 12)
    };
    out.verdict = extracted.anchorRatio > 0.6
      ? "LIST_PAGE（只发现链接，不入库；需要 /news/* 之类路径规则）"
      : extracted.text.length > 200
        ? "CONTENT_PAGE（可作为入库页）"
        : "SHORT_PAGE（正文过短，建议只做发现）";
    out.ms = Date.now() - started;
  } catch (error) {
    out.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    out.ms = Date.now() - started;
  }
  console.log(JSON.stringify(out, null, 2));
}
