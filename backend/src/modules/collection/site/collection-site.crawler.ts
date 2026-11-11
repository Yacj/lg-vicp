/**
 * 站点采集执行器（确定性，不依赖 LLM 决策）。
 * 只访问 B 端授权的单一站点：同源、robots、限速、深度/页数/字节/耗时上限、去重、失败原因、可取消。
 * 网页内容只作为未审核采集来源保存，不写 Knowledge/Standard/Thermal，不覆盖任何已确认资料。
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import {
  collectionRecords,
  collectionRuns,
  collectionSources,
  collectionTasks,
  type CollectionSiteLimits
} from "../../../db/schema.js";
import { env } from "../../../config/env.js";
import { asConflictError } from "../../../shared/database-errors.js";
import { buildExcerpt, extractPage } from "./collection-html.js";
import {
  isHtmlContentType,
  isSameOrigin,
  safeFetch,
  type SafeFetchOptions,
  type SafeFetchResult
} from "./collection-net-guard.js";
import { EMPTY_ROBOTS, isAllowedByRobots, parseRobotsTxt, type RobotsRules } from "./collection-robots.js";
import { evaluateRelevance, matchKeywordHits, matchesAnyPattern, parseCollectionSkill, type ParsedCollectionSkill } from "./collection-skill.js";
import { summarizeCollectionPage } from "./collection-site.ai-summary.js";

export type SiteFetch = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

export type SiteCrawlDeps = {
  db: Database;
  fetchPage?: SiteFetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
};

export type SiteCrawlResult = {
  status: "COMPLETED" | "PARTIAL" | "FAILED" | "CANCELLED";
  discoveredCount: number;
  processedCount: number;
  successCount: number;
  failedCount: number;
  duplicateCount: number;
  /** 按策略跳过的页面数（跨站登录墙、非 HTML 等），不计入失败 */
  skippedCount: number;
  message: string;
};

const RETRIES = 2;
/** 距本次运行截止还不到这个时间就不再发起 AI 摘要（单条上限 20s） */
const SUMMARY_RESERVE_MS = 25_000;
/** 上游瞬时故障才值得重试：5xx 与限流；4xx 是确定性拒绝 */
function shouldRetryStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 408;
}

/**
 * 判断跳转目标是不是登录墙。
 * 政务站点（安徽为例）同源页面会 302 到 sso.xxx.gov.cn/uccp-server/login，
 * 这种页面没有登录态永远拿不到内容，属于「采不了」而不是「采集失败」。
 */
const LOGIN_HOST = /(^|[.-])(sso|cas|oauth2?|auth|login|passport)(?=[.-]|$)/i;
const LOGIN_PATH = /^\/(?:[^/?#]*\/)*?(login|loginCallBack|signin|signon|sso|cas|oauth2?|uccp)([/?#]|$)/i;

export function looksLikeLoginWall(finalUrl: string, redirects: readonly string[]): boolean {
  const isLoginish = (raw: string): boolean => {
    try {
      const url = new URL(raw);
      if (LOGIN_HOST.test(url.hostname)) return true;
      if (LOGIN_PATH.test(url.pathname)) return true;
      // 登录服务常常是 /portal?service=<回调> 这种形态
      return /[?&](service|redirect_uri)=/i.test(url.search) && /login|sso|cas|auth/i.test(url.pathname);
    } catch {
      return /login|sso|cas/i.test(raw);
    }
  };
  return [finalUrl, ...redirects].some(isLoginish);
}

const ROBOTS_MAX_BYTES = 64 * 1024;
const BINARY_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|gz|tar|jpe?g|png|gif|webp|bmp|ico|svg|mp4|m4a|mp3|wav|avi|mov|exe|msi|dmg|iso|woff2?|ttf|otf|eot|apk)$/i;

export const DEFAULT_SITE_LIMITS: CollectionSiteLimits = {
  maxPages: env.COLLECTION_SITE_MAX_PAGES,
  maxDepth: env.COLLECTION_SITE_MAX_DEPTH,
  maxBytesPerPage: env.COLLECTION_SITE_MAX_BYTES_PER_PAGE,
  maxTotalBytes: env.COLLECTION_SITE_MAX_TOTAL_BYTES,
  maxDurationMs: env.COLLECTION_SITE_MAX_DURATION_MS,
  minIntervalMs: env.COLLECTION_SITE_MIN_INTERVAL_MS
};

/** 前端/Skill 只能在上限内收敛，不能放大 */
export function clampSiteLimits(input: Partial<CollectionSiteLimits> | null | undefined): CollectionSiteLimits {
  const pick = (value: unknown, fallback: number, min: number, max: number) => {
    const numeric = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
    return Math.min(Math.max(numeric, min), max);
  };
  return {
    maxPages: pick(input?.maxPages, DEFAULT_SITE_LIMITS.maxPages, 1, DEFAULT_SITE_LIMITS.maxPages),
    maxDepth: pick(input?.maxDepth, DEFAULT_SITE_LIMITS.maxDepth, 0, DEFAULT_SITE_LIMITS.maxDepth),
    maxBytesPerPage: pick(input?.maxBytesPerPage, DEFAULT_SITE_LIMITS.maxBytesPerPage, 10_000, DEFAULT_SITE_LIMITS.maxBytesPerPage),
    maxTotalBytes: pick(input?.maxTotalBytes, DEFAULT_SITE_LIMITS.maxTotalBytes, 100_000, DEFAULT_SITE_LIMITS.maxTotalBytes),
    maxDurationMs: pick(input?.maxDurationMs, DEFAULT_SITE_LIMITS.maxDurationMs, 5_000, DEFAULT_SITE_LIMITS.maxDurationMs),
    minIntervalMs: pick(input?.minIntervalMs, DEFAULT_SITE_LIMITS.minIntervalMs, 200, DEFAULT_SITE_LIMITS.minIntervalMs)
  };
}

export function siteUrlFingerprint(url: string): string {
  return createHash("sha256").update(`site:${url}`).digest("hex");
}

function failedFingerprint(runId: string, url: string): string {
  return createHash("sha256").update(`failed:${runId}:${url}`).digest("hex");
}

export function contentFingerprint(text: string): string {
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex");
}

function canonicalize(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    const sorted = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    url.search = "";
    for (const [key, value] of sorted) url.searchParams.append(key, value);
    return url.toString();
  } catch {
    return raw;
  }
}

async function fetchRobots(deps: SiteCrawlDeps, origin: string): Promise<RobotsRules> {
  const fetchPage = deps.fetchPage ?? safeFetch;
  try {
    const result = await fetchPage(`${origin}/robots.txt`, {
      timeoutMs: 8_000,
      maxBytes: ROBOTS_MAX_BYTES,
      accept: "text/plain"
    });
    if (result.status >= 400) return { ...EMPTY_ROBOTS, fetched: false, note: `robots.txt 返回 ${result.status}` };
    return parseRobotsTxt(result.body.toString("utf8"), env.COLLECTION_SITE_USER_AGENT);
  } catch {
    return EMPTY_ROBOTS;
  }
}

function skillFor(source: { skillMarkdown: string | null }): ParsedCollectionSkill {
  return parseCollectionSkill(source.skillMarkdown ?? "");
}

export async function runSiteCollection(
  deps: SiteCrawlDeps,
  input: { runId: string; taskId: string; sourceId: string; actorId?: string | null }
): Promise<SiteCrawlResult> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const fetchPage = deps.fetchPage ?? safeFetch;

  const [source] = await deps.db.select().from(collectionSources).where(eq(collectionSources.id, input.sourceId)).limit(1);
  const [run] = await deps.db.select().from(collectionRuns).where(eq(collectionRuns.id, input.runId)).limit(1);
  if (!source || !run) {
    return { status: "FAILED", discoveredCount: 0, processedCount: 0, successCount: 0, failedCount: 0, duplicateCount: 0, skippedCount: 0, message: "采集任务或运行记录不存在" };
  }

  const startedAt = now();
  await deps.db.update(collectionRuns).set({ status: "RUNNING", startedAt, updatedAt: startedAt }).where(eq(collectionRuns.id, run.id));
  await deps.db.update(collectionTasks).set({ status: "RUNNING", startedAt, errorMessage: null, updatedAt: startedAt }).where(eq(collectionTasks.id, input.taskId));

  const skill = skillFor(source);
  const limits = clampSiteLimits(source.limitsJson);
  const startUrl = canonicalize(source.sourceUrl);
  const origin = new URL(startUrl).origin;
  const deadline = Date.now() + limits.maxDurationMs;
  const robots = await fetchRobots(deps, origin);
  const minInterval = Math.max(limits.minIntervalMs, robots.crawlDelayMs ?? 0);

  const queue: Array<{ url: string; depth: number }> = [{ url: startUrl, depth: 0 }];
  const queued = new Set<string>([startUrl]);
  const visited = new Set<string>();
  let discoveredCount = 1;
  let contentProcessed = 0;

  // 分页：列表页常是 JS 提交表单，HTML 里没有第 2 页链接，只能按模板展开。
  // 深度仍记为 0，这样列表页里的公告链接才是「一级详情页」。
  if (skill.paginationTemplate && skill.maxListPages > 0) {
    for (let pageNo = 2; pageNo <= skill.maxListPages; pageNo += 1) {
      try {
        const expanded = skill.paginationTemplate.replace(/\{page\}/g, String(pageNo));
        const absolute = canonicalize(new URL(expanded, startUrl).toString());
        if (!isSameOrigin(origin, absolute) || queued.has(absolute)) continue;
        queued.add(absolute);
        queue.push({ url: absolute, depth: 0 });
        discoveredCount += 1;
      } catch {
        break;
      }
    }
  }
  let scopeDiscovered = 0;
  let processedCount = 0;
  let successCount = 0;
  let failedCount = 0;
  let duplicateCount = 0;
  /** 跳过：跨站跳转 / 需登录 / 内容类型不符等「按策略不采」的页面，不算失败 */
  let skippedCount = 0;
  let skippedLoginCount = 0;
  /** AI 摘要调用预算（单次运行上限），避免一个数据源烧掉大量模型额度 */
  let aiSummaryUsed = 0;
  let aiSummaryCount = 0;
  let totalBytes = 0;
  let lastFetchAt = 0;
  let cancelled = false;
  let timeoutReached = false;
  let fatalMessage: string | null = null;
  let lastProgressAt = 0;

  const progress = async (currentUrl: string | null, force = false) => {
    const stamp = Date.now();
    if (!force && stamp - lastProgressAt < 700) return;
    lastProgressAt = stamp;
    await deps.db.update(collectionRuns).set({
      currentUrl,
      discoveredCount,
      processedCount,
      successCount,
      failedCount,
      duplicateCount,
      storedCount: successCount,
      visitedUrlsJson: [...visited].slice(0, 500),
      updatedAt: now()
    }).where(eq(collectionRuns.id, run.id));
  };

  const recordFailure = async (url: string, reason: string, depth: number, httpStatus?: number) => {
    failedCount += 1;
    const title = url.length > 240 ? `${url.slice(0, 240)}…` : url;
    try {
      await deps.db.insert(collectionRecords).values({
        sourceId: source.id,
        taskId: input.taskId,
        runId: run.id,
        title,
        url,
        collectedAt: now(),
        summary: reason.slice(0, 500),
        runStatus: "FAILED",
        failureReason: reason.slice(0, 1000),
        httpStatus: httpStatus ?? null,
        reviewStatus: "UNREVIEWED",
        visibility: source.visibility,
        fingerprint: failedFingerprint(run.id, url),
        rawDataJson: { depth, source: "site_collection", error: true }
      });
    } catch (error) {
      if (!asConflictError(error, "失败记录重复")) throw error;
    }
  };

  while (queue.length > 0) {
    if (Date.now() > deadline) {
      timeoutReached = true;
      fatalMessage = fatalMessage ?? `达到单次采集时长上限（${Math.round(limits.maxDurationMs / 1000)} 秒）`;
      break;
    }

    // 列表页（深度 0）优先出队：否则详情页的「优先入队」会把分页页挤到后面，
    // 页数配额用完时第 3 页可能还没被访问。
    const listIndex = queue.findIndex((item) => item.depth === 0);
    const next = listIndex >= 0 ? queue.splice(listIndex, 1)[0]! : queue.shift()!;

    const [runState] = await deps.db.select({ cancelRequestedAt: collectionRuns.cancelRequestedAt })
      .from(collectionRuns).where(eq(collectionRuns.id, run.id)).limit(1);
    if (runState?.cancelRequestedAt) {
      cancelled = true;
      break;
    }

    const url = next.url;
    if (visited.has(url)) continue;
    visited.add(url);

    // 页数配额只约束内容页（详情），列表分页不占配额
    const isContentPage = next.depth >= 1;
    if (isContentPage && contentProcessed >= limits.maxPages) {
      fatalMessage = fatalMessage ?? `达到单次采集页数上限（${limits.maxPages} 页）`;
      break;
    }
    if (isContentPage) contentProcessed += 1;

    if (matchesAnyPattern(url, skill.ignorePatterns)) {
      processedCount += 1;
      await progress(url);
      continue;
    }
    if (BINARY_EXTENSIONS.test(new URL(url).pathname)) {
      processedCount += 1;
      await progress(url);
      continue;
    }
    const parsedUrl = new URL(url);
    if (!isAllowedByRobots(robots, `${parsedUrl.pathname}${parsedUrl.search}`)) {
      processedCount += 1;
      await recordFailure(url, "robots.txt 不允许采集该路径", next.depth);
      await progress(url);
      continue;
    }
    if (totalBytes >= limits.maxTotalBytes) {
      fatalMessage = fatalMessage ?? "达到单次采集总字节上限";
      break;
    }

    const wait = minInterval - (Date.now() - lastFetchAt);
    if (wait > 0) await sleep(wait);

    let response: SafeFetchResult | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      try {
        response = await fetchPage(url, {
          timeoutMs: 15_000,
          maxBytes: limits.maxBytesPerPage,
          maxRedirects: 5
        });
        lastFetchAt = Date.now();
        // 5xx / 429 多是上游瞬时抖动（政务站点高峰期常见），退避后再试；
        // 4xx 是确定性拒绝（404/403），重试没意义，直接落失败。
        if (attempt < RETRIES && shouldRetryStatus(response.status)) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        break;
      } catch (error) {
        lastError = error;
        lastFetchAt = Date.now();
        if (attempt < RETRIES) await sleep(300 * (attempt + 1));
      }
    }
    lastFetchAt = Date.now();

    if (!response) {
      processedCount += 1;
      const message = lastError instanceof Error ? lastError.message : "页面抓取失败";
      await recordFailure(url, message.slice(0, 300), next.depth);
      await progress(url);
      continue;
    }
    if (response.status < 200 || response.status >= 400) {
      processedCount += 1;
      await recordFailure(url, `HTTP ${response.status}`, next.depth, response.status);
      await progress(url);
      continue;
    }
    if (!isHtmlContentType(response.contentType)) {
      // 附件 / 接口返回的 JSON 等：本来就采不到正文，按跳过处理
      processedCount += 1;
      skippedCount += 1;
      await progress(url);
      continue;
    }

    const finalUrl = canonicalize(response.finalUrl);
    if (!isSameOrigin(origin, finalUrl)) {
      // 同源页面被 302 到站外，几乎都是政务单点登录（SSO）登录墙：
      // 这不是「采集失败」，是「采不了」，按跳过处理，不写失败记录。
      processedCount += 1;
      skippedCount += 1;
      if (looksLikeLoginWall(finalUrl, response.redirects)) skippedLoginCount += 1;
      await progress(url);
      continue;
    }

    totalBytes += response.body.length;
    const html = response.body.toString("utf8");
    const page = extractPage(html, finalUrl, { contentHint: skill.contentHint });
    const canonicalUrl = canonicalize(page.canonicalUrl && isSameOrigin(origin, page.canonicalUrl) ? page.canonicalUrl : finalUrl);
    processedCount += 1;

    if (!isSameOrigin(origin, canonicalUrl)) {
      await recordFailure(url, "页面规范地址不在授权站点内，已拒绝", next.depth, response.status);
      await progress(finalUrl);
      continue;
    }
    if (matchesAnyPattern(canonicalUrl, skill.ignorePatterns)) {
      await progress(finalUrl);
      continue;
    }

    const relevance = evaluateRelevance({ url: canonicalUrl, title: page.title, text: page.text, skill, anchorRatio: page.anchorRatio });

    // 列表页/首页常常不命中关键词，但仍要沿同源链接继续发现；是否入库由 relevance 决定
    if (next.depth < limits.maxDepth) {
      const maxDiscover = limits.maxPages * 4;
      const maxScopeDiscover = limits.maxPages * 8;
      for (const link of page.links) {
        const candidate = canonicalize(link);
        if (!isSameOrigin(origin, candidate)) continue;
        if (queued.has(candidate) || visited.has(candidate)) continue;
        if (matchesAnyPattern(candidate, skill.ignorePatterns)) continue;
        if (BINARY_EXTENSIONS.test(new URL(candidate).pathname)) continue;
        // 声明了「抓取」范围就只跟范围内的链接：站内导航（施工信息、主体库、
        // 信用信息等）既采不到目标内容，还会因为 502 或登录墙把运行拖成「部分成功」。
        if (skill.includePatterns.length > 0 && !matchesAnyPattern(candidate, skill.includePatterns)) continue;
        // 命中「抓取页面」的目标链接不受发现配额限制，并且优先处理，
        // 否则导航链接会先占满配额，正文页永远排不上队（真实站点实测问题）
        const prioritized = matchesAnyPattern(candidate, skill.includePatterns);
        if (prioritized) {
          if (scopeDiscovered >= maxScopeDiscover) continue;
          queued.add(candidate);
          queue.unshift({ url: candidate, depth: next.depth + 1 });
          scopeDiscovered += 1;
        }
        else {
          if (discoveredCount >= maxDiscover) continue;
          queued.add(candidate);
          queue.push({ url: candidate, depth: next.depth + 1 });
        }
        discoveredCount += 1;
      }
    }
    if (!relevance.relevant) {
      await progress(finalUrl);
      continue;
    }

    const contentHash = contentFingerprint(page.text);
    const [existing] = await deps.db.select({ id: collectionRecords.id })
      .from(collectionRecords)
      .where(and(eq(collectionRecords.sourceId, source.id), eq(collectionRecords.contentHash, contentHash)))
      .limit(1);
    if (existing || successCount >= env.COLLECTION_SITE_MAX_RECORDS) {
      duplicateCount += 1;
      await progress(finalUrl);
      continue;
    }

    try {
      // 过滤词决定是否入库；标注词只用于打标签，命中几个记几个（有的详情页没有）
      const labelHits = matchKeywordHits(`${page.title}\n${page.text}`, skill.labelKeywords);
      const keywordTags = [...new Set([...relevance.hits, ...labelHits])];
      const excerpt = buildExcerpt(page.text, 300);

      // AI 摘要：只在数据源开启时做，且要留足时间余量；失败就用截断摘要，不阻塞入库
      const aiBudgetLeft =
        aiSummaryUsed < env.COLLECTION_AI_SUMMARY_PER_RUN && Date.now() < deadline - SUMMARY_RESERVE_MS;
      const aiSummary = aiBudgetLeft
        ? await summarizeCollectionPage(deps.db, {
            title: page.title,
            text: page.text,
            keywords: [...new Set([...skill.keywords, ...skill.labelKeywords])]
          })
        : null;
      if (aiBudgetLeft) aiSummaryUsed += 1;
      if (aiSummary) aiSummaryCount += 1;

      await deps.db.insert(collectionRecords).values({
        sourceId: source.id,
        taskId: input.taskId,
        runId: run.id,
        title: page.title.slice(0, 250),
        url: canonicalUrl,
        publishedAt: page.publishedAt,
        collectedAt: now(),
        keywordsJson: keywordTags,
        summary: aiSummary?.summary ?? excerpt,
        contentText: page.text,
        contentHash,
        version: 1,
        runStatus: "SUCCESS",
        httpStatus: response.status,
        reviewStatus: "UNREVIEWED",
        visibility: source.visibility,
        fingerprint: siteUrlFingerprint(canonicalUrl),
        rawDataJson: {
          source: "site_collection",
          depth: next.depth,
          contentType: response.contentType,
          publishedEvidence: page.publishedEvidence,
          relevanceReason: relevance.reason,
          anchorRatio: Number(page.anchorRatio.toFixed(3)),
          contentLength: page.text.length,
          bytes: response.body.length,
          redirects: response.redirects,
          // 保留原始截断摘要与 AI 结果，便于对照「模型说了什么 / 原文是什么」
          excerpt,
          aiSummary: aiSummary
            ? { text: aiSummary.summary, findings: aiSummary.findings, model: aiSummary.model, at: now().toISOString() }
            : null
        }
      });
      successCount += 1;
    } catch (error) {
      if (asConflictError(error, "重复采集")) duplicateCount += 1;
      else throw error;
    }

    if (next.depth < limits.maxDepth) {
      const maxDiscover = limits.maxPages * 4;
      const maxScopeDiscover = limits.maxPages * 8;
      for (const link of page.links) {
        const candidate = canonicalize(link);
        if (!isSameOrigin(origin, candidate)) continue;
        if (queued.has(candidate) || visited.has(candidate)) continue;
        if (matchesAnyPattern(candidate, skill.ignorePatterns)) continue;
        if (BINARY_EXTENSIONS.test(new URL(candidate).pathname)) continue;
        // 声明了「抓取」范围就只跟范围内的链接：站内导航（施工信息、主体库、
        // 信用信息等）既采不到目标内容，还会因为 502 或登录墙把运行拖成「部分成功」。
        if (skill.includePatterns.length > 0 && !matchesAnyPattern(candidate, skill.includePatterns)) continue;
        // 命中「抓取页面」的目标链接不受发现配额限制，并且优先处理，
        // 否则导航链接会先占满配额，正文页永远排不上队（真实站点实测问题）
        const prioritized = matchesAnyPattern(candidate, skill.includePatterns);
        if (prioritized) {
          if (scopeDiscovered >= maxScopeDiscover) continue;
          queued.add(candidate);
          queue.unshift({ url: candidate, depth: next.depth + 1 });
          scopeDiscovered += 1;
        }
        else {
          if (discoveredCount >= maxDiscover) continue;
          queued.add(candidate);
          queue.push({ url: candidate, depth: next.depth + 1 });
        }
        discoveredCount += 1;
      }
    }
    await progress(finalUrl);
  }

  const finishedAt = now();
  const status: SiteCrawlResult["status"] = cancelled
    ? "CANCELLED"
    : successCount === 0 && failedCount > 0
      ? "FAILED"
      : // 一个内容都没采到、全是跳过：多半是整站要登录，别报「已完成」
        successCount === 0 && skippedLoginCount > 0
        ? "FAILED"
        : failedCount > 0
          ? "PARTIAL"
          : "COMPLETED";
  const aiNote = aiSummaryCount > 0 ? `，AI 摘要 ${aiSummaryCount} 条` : "";
  const skipNote = skippedCount > 0
    ? `，跳过 ${skippedCount} 个${skippedLoginCount > 0 ? `（需登录 ${skippedLoginCount}）` : ""}`
    : "";
  // 声明了抓取范围却一条都没发现：多半是范围写得太窄，直接点出来，别让人以为是站点没内容
  const scopeHint = successCount === 0 && failedCount === 0 && skill.includePatterns.length > 0
    ? `；未发现符合「抓取：${skill.includePatterns.join("、")}」的页面，请检查抓取范围`
    : "";
  const message = cancelled
    ? "采集已被取消"
    : fatalMessage
      ?? (successCount === 0 && skippedLoginCount > 0
        ? `目标页面需要登录后访问（跳转到政务单点登录），未采集到内容`
        : `采集结束：成功 ${successCount} 条，失败 ${failedCount} 条，去重 ${duplicateCount} 条${skipNote}${aiNote}${scopeHint}`);

  await deps.db.update(collectionRuns).set({
    status,
    currentUrl: null,
    discoveredCount,
    processedCount,
    successCount,
    failedCount,
    duplicateCount,
    storedCount: successCount,
    visitedUrlsJson: [...visited].slice(0, 500),
    errorMessage: status === "FAILED" || status === "PARTIAL" ? (fatalMessage ?? (timeoutReached ? "采集超时" : null)) : null,
    finishedAt,
    updatedAt: finishedAt
  }).where(eq(collectionRuns.id, run.id));

  await deps.db.update(collectionTasks).set({
    status: status === "CANCELLED" ? "CANCELLED" : status,
    resultMeta: {
      runId: run.id,
      discoveredCount,
      processedCount,
      successCount,
      failedCount,
      duplicateCount,
      skippedCount,
      robotsNote: robots.note
    },
    errorMessage: status === "FAILED" ? message : null,
    finishedAt,
    updatedAt: finishedAt
  }).where(eq(collectionTasks.id, input.taskId));

  await deps.db.update(collectionSources).set({
    lastCollectedAt: successCount > 0 ? finishedAt : source.lastCollectedAt,
    lastRunAt: finishedAt,
    updatedAt: finishedAt
  }).where(eq(collectionSources.id, source.id));

  return { status, discoveredCount, processedCount, successCount, failedCount, duplicateCount, skippedCount, message };
}
