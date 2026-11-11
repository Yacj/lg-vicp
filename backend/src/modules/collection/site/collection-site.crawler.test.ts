import "dotenv/config";
import { describe, expect, it, vi } from "vitest";
import { collectionRecords, collectionRuns, collectionSources, collectionTasks } from "../../../db/schema.js";
import { looksLikeLoginWall, runSiteCollection, type SiteCrawlDeps } from "./collection-site.crawler.js";
import type { SafeFetchResult } from "./collection-net-guard.js";

const ORIGIN = "https://ggzy.demo.gov.cn";

type Captured = Array<Record<string, unknown>>;

function htmlResponse(url: string, html: string, extra: Partial<SafeFetchResult> = {}): SafeFetchResult {
  return {
    status: 200,
    finalUrl: url,
    contentType: "text/html; charset=utf-8",
    body: Buffer.from(html, "utf8"),
    truncated: false,
    redirects: [],
    ...extra
  };
}

/**
 * 极简假 DB：只实现爬虫用到的 select/insert/update 形状。
 * 用真库会把单测绑到 Postgres 上，这里只需要「数据源 + 运行」两条记录和 insert 捕获。
 */
function createFakeDb(
  source: Record<string, unknown>,
  run: Record<string, unknown>,
  options: { insertError?: unknown } = {}
) {
  const inserted: Captured = [];
  const db = {
    select() {
      return {
        from(table: unknown) {
          return {
            where() {
              const rows = table === collectionSources ? [source] : table === collectionRuns ? [run] : [];
              return Object.assign(Promise.resolve(rows), { limit: async () => rows });
            }
          };
        }
      };
    },
    insert(table: unknown) {
      return {
        values: async (value: Record<string, unknown>) => {
          if (table === collectionRecords && options.insertError) throw options.insertError;
          if (table === collectionRecords) inserted.push(value);
          return [];
        }
      };
    },
    update() {
      return { set: () => ({ where: async () => ({}) }) };
    }
  };
  return { db, inserted };
}

function createDeps(inserted: Captured, handler: (url: string, call: number) => SafeFetchResult): SiteCrawlDeps {
  const calls = new Map<string, number>();
  const fetchPage = vi.fn(async (url: string) => {
    const call = (calls.get(url) ?? 0) + 1;
    calls.set(url, call);
    if (url.endsWith("/robots.txt")) {
      return { status: 404, finalUrl: url, contentType: "text/plain", body: Buffer.from(""), truncated: false, redirects: [] };
    }
    return handler(url, call);
  });
  void inserted;
  return {
    db: {} as never,
    fetchPage,
    sleep: async () => {},
    now: () => new Date("2026-11-02T08:00:00.000Z")
  };
}

const SOURCE = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "演示站点",
  sourceUrl: `${ORIGIN}/kyqcr/list`,
  skillMarkdown: ["关键词：土地", "抓取：/newDetail", "正文：#crgg"].join("\n"),
  limitsJson: { maxPages: 5, maxDepth: 2, maxDurationMs: 20_000, minIntervalMs: 0 },
  visibility: "PRIVATE",
  createdById: null,
  lastCollectedAt: null,
  enabled: true,
  frequency: "MANUAL"
};

const RUN = { id: "00000000-0000-4000-8000-000000000002", cancelRequestedAt: null };

describe("站点采集的失败口径（真实站点 502 / 登录墙）", () => {
  it("列表页 502 会退避重试，恢复后照常采到详情", async () => {
    const { db, inserted } = createFakeDb(SOURCE, RUN);
    const deps = createDeps(inserted, (url, call) => {
      if (url === `${ORIGIN}/kyqcr/list`) {
        // 第一次 502（政务站点高峰期常见），重试后恢复
        if (call === 1) {
          return { status: 502, finalUrl: url, contentType: "text/html", body: Buffer.from("bad gateway"), truncated: false, redirects: [] };
        }
        return htmlResponse(url, `<a href="/tdsyq/newDetail?guid=1">土地出让公告</a>`);
      }
      return htmlResponse(
        url,
        `<div id="crgg"><p class="article-title" id="title">某地块国有建设用地使用权出让公告</p>
         <div><label>公告时间：</label><span>2026-10-30 16:08:37</span></div>
         <p>土地用途：工业用地</p></div>`
      );
    });

    const result = await runSiteCollection(
      { ...deps, db: db as never },
      { runId: RUN.id, taskId: "t1", sourceId: SOURCE.id }
    );

    expect(result.failedCount).toBe(0);
    expect(result.successCount).toBe(1);
    expect(result.status).toBe("COMPLETED");
    expect(inserted.filter((row) => row.runStatus === "FAILED")).toHaveLength(0);
  });

  it("声明抓取范围后不再跟站内导航链接（避免 502 / 登录墙污染运行）", async () => {
    const { db } = createFakeDb(SOURCE, RUN);
    const visited: string[] = [];
    const deps = createDeps([], (url) => {
      visited.push(url);
      if (url === `${ORIGIN}/kyqcr/list`) {
        return htmlResponse(
          url,
          `<a href="/jsgc/list?tenderProjectType=5">施工信息</a>
           <a href="/zhutiku/ztLegalInfoList">主体库</a>
           <a href="/tdsyq/newDetail?guid=1">土地出让公告</a>`
        );
      }
      return htmlResponse(
        url,
        `<div id="crgg"><p class="article-title" id="title">某地块出让公告</p><p>土地用途：工业</p></div>`
      );
    });

    await runSiteCollection({ ...deps, db: db as never }, { runId: RUN.id, taskId: "t1", sourceId: SOURCE.id });

    expect(visited.some((url) => url.includes("/jsgc/"))).toBe(false);
    expect(visited.some((url) => url.includes("/zhutiku/"))).toBe(false);
    expect(visited.some((url) => url.includes("/tdsyq/newDetail"))).toBe(true);
  });

  it("跳转到政务单点登录按「跳过」处理，不写失败记录", async () => {
    const { db, inserted } = createFakeDb(SOURCE, RUN);
    const deps = createDeps(inserted, (url) => {
      if (url === `${ORIGIN}/kyqcr/list`) {
        return htmlResponse(url, `<a href="/tdsyq/newDetail?guid=9">需要登录的公告</a>`);
      }
      return htmlResponse(url, "<html>login</html>", {
        finalUrl: "https://sso.demo.gov.cn/uccp-server/login?service=https%3A%2F%2Fggzy.demo.gov.cn%2FloginCallBack",
        redirects: ["https://sso.demo.gov.cn/uccp-server/login?service=x"]
      });
    });

    const result = await runSiteCollection(
      { ...deps, db: db as never },
      { runId: RUN.id, taskId: "t1", sourceId: SOURCE.id }
    );

    expect(result.failedCount).toBe(0);
    expect(result.skippedCount).toBe(1);
    expect(inserted.filter((row) => row.runStatus === "FAILED")).toHaveLength(0);
    // 一个内容都没采到、且全是登录墙 → 不能报「已完成」
    expect(result.status).toBe("FAILED");
    expect(result.message).toContain("需要登录");
  });
});

describe("登录墙识别", () => {
  it("识别政务 SSO 与 loginCallBack", () => {
    expect(looksLikeLoginWall("https://sso.ahzwfw.gov.cn/uccp-server/login?appCode=x", [])).toBe(true);
    expect(looksLikeLoginWall("https://ggzy.ah.gov.cn/loginCallBack?flag=zhuti", [])).toBe(true);
  });

  it("普通内容页不算登录墙", () => {
    expect(looksLikeLoginWall("https://ggzy.ah.gov.cn/tdsyq/newDetail?guid=1", [])).toBe(false);
    expect(looksLikeLoginWall("https://ggzy.ah.gov.cn/kyqcr/list", [`${ORIGIN}/kyqcr/list`])).toBe(false);
  });
});

void collectionTasks;


describe("重复入库不拖垮运行（真实故障回归）", () => {
  it("唯一键冲突按去重计数，运行照常完成", async () => {
    // drizzle 会把 SQL 错误包一层，code 在 cause 上：只判外层会让整次采集失败
    const insertError = {
      name: "DrizzleQueryError",
      message: 'Failed query: insert into "collection_records" ...',
      cause: { code: "23505", constraint: "collection_records_fingerprint_unique" }
    };
    const { db } = createFakeDb(SOURCE, RUN, { insertError });
    const deps = createDeps([], (url) => {
      if (url === `${ORIGIN}/kyqcr/list`) {
        return htmlResponse(url, `<a href="/tdsyq/newDetail?guid=1">土地出让公告</a>`);
      }
      return htmlResponse(
        url,
        `<div id="crgg"><p class="article-title" id="title">某地块出让公告</p><p>土地用途：工业</p></div>`
      );
    });

    const result = await runSiteCollection(
      { ...deps, db: db as never },
      { runId: RUN.id, taskId: "t1", sourceId: SOURCE.id }
    );

    expect(result.duplicateCount).toBe(1);
    expect(result.failedCount).toBe(0);
    expect(result.successCount).toBe(0);
    expect(result.status).toBe("COMPLETED");
  });
});
