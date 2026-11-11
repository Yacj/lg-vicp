/**
 * 01 模块 · 网站采集 MVP 隔离验收脚本。
 * 真实起点：新建独立随机库 → 迁移 → 启动真实 Fastify 路由（inject）→ 本地夹具站点真实 HTTP 采集
 * → 运行详情/记录 → 开启 AI 查询 → 只读检索（B/C 两种身份）→ 清理。
 *
 * 安全边界：
 * - 只连随机隔离库，结束即删除；不写生产库。
 * - REDIS_URL 指向本机不可达端口，队列 add 被替换为内存记录，不投递生产 Redis。
 * - 出网只访问本机夹具站点，且仅通过 COLLECTION_SITE_ALLOW_PRIVATE_HOSTS 白名单放行。
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import http from "node:http";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const baseUrl = process.env.DATABASE_URL!;
const dbName = `vicp_mod01_uat_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
const isolatedUrl = (() => {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
})();

const results: Array<{ step: string; status: "PASS" | "FAIL"; detail: string }> = [];
function record(step: string, ok: boolean, detail: string) {
  results.push({ step, status: ok ? "PASS" : "FAIL", detail });
  console.log(`${ok ? "PASS" : "FAIL"} · ${step} · ${detail}`);
}

const adminClient = postgres(baseUrl, { max: 1 });
await adminClient.unsafe(`create database "${dbName}"`);
console.log(`隔离库已创建：${dbName}`);

process.env.DATABASE_URL = isolatedUrl;
process.env.REDIS_URL = "redis://127.0.0.1:6399";
process.env.NODE_ENV = "test";
process.env.COLLECTION_SITE_ALLOW_PRIVATE_HOSTS = "";
process.env.COLLECTION_SITE_MIN_INTERVAL_MS = "200";
process.env.COLLECTION_SITE_MAX_PAGES = "12";
process.env.COLLECTION_SITE_MAX_DEPTH = "2";

const migrationClient = postgres(isolatedUrl, { max: 1 });
await migrate(drizzle(migrationClient), { migrationsFolder: "drizzle" });
await migrationClient.end();
console.log("迁移完成");

const { buildApp } = await import("../src/app.js");
const { signAccessToken } = await import("../src/modules/auth/auth.service.js");
const { users, userAppAccess, collectionRuns } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");
const { runSiteCollection } = await import("../src/modules/collection/site/collection-site.crawler.js");
const { searchCollectedRecords } = await import("../src/modules/collection/site/collection-search.service.js");

const app = await buildApp();
const queuedJobs: Array<Record<string, unknown>> = [];
// 测试替身：不投递真实队列，不改业务实现
(app.queues.collectionFetch as unknown as { add: (...args: unknown[]) => Promise<unknown> }).add =
  async (name: unknown, data: unknown) => {
    queuedJobs.push({ name, data });
    return { id: `stub-${queuedJobs.length}` };
  };
(app.redis as unknown as { exists: () => Promise<number> }).exists = async () => 0;

const [admin] = await app.db.insert(users).values({
  email: `mod01-admin-${dbName}@example.invalid`,
  displayName: "验收管理员",
  role: "SUPER_ADMIN",
  adminLoginEnabled: true,
  status: "ACTIVE"
}).returning();
await app.db.insert(userAppAccess).values([
  { userId: admin!.id, app: "ADMIN", role: "SUPER_ADMIN", status: "ACTIVE" },
  { userId: admin!.id, app: "CLIENT", role: "NORMAL_USER", status: "ACTIVE" }
]);
const [normalAdmin] = await app.db.insert(users).values({
  email: `mod01-normal-${dbName}@example.invalid`,
  displayName: "普通后台账号",
  role: "NORMAL_USER",
  adminLoginEnabled: true,
  status: "ACTIVE"
}).returning();
await app.db.insert(userAppAccess).values({ userId: normalAdmin!.id, app: "ADMIN", role: "NORMAL_USER", status: "ACTIVE" });

const adminToken = signAccessToken(app, admin!.id, "B_ADMIN");
const normalToken = signAccessToken(app, normalAdmin!.id, "B_ADMIN");

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function inject(method: "GET" | "POST" | "PUT", url: string, token: string, payload?: unknown) {
  const response = await app.inject({ method, url, headers: auth(token), payload: payload as never });
  return { statusCode: response.statusCode, body: response.json() as Record<string, any> };
}

// ---------------------------------------------------------------- 夹具站点
const FIXTURE_HTML = {
  "/": `<html><head><title>公告列表</title></head><body>
    <nav><a href="/blocked">屏蔽页</a></nav>
    <ul>
      <li><a href="/news/1">外墙保温燃烧性能新要求</a></li>
      <li><a href="/news/2">外墙保温施工要点</a></li>
      <li><a href="/news/dup">重复内容页</a></li>
      <li><a href="/missing">失效页</a></li>
      <li><a href="/file.pdf">附件</a></li>
      <li><a href="/goto-internal">跳转</a></li>
      <li><a href="http://127.0.0.1:1/external">站外</a></li>
    </ul></body></html>`,
  "/news/1": `<html><head><title>外墙保温燃烧性能新要求</title>
    <meta property="article:published_time" content="2026-02-01T08:00:00+08:00" /></head>
    <body><article><h1>外墙保温燃烧性能新要求</h1>
    <p>外墙保温材料燃烧性能等级应符合 A 级要求，并留存检测报告。</p></article></body></html>`,
  "/news/2": `<html><head><title>外墙保温施工要点</title></head>
    <body><article><h1>外墙保温施工要点</h1>
    <p>外墙保温施工应控制粘结面积率，燃烧性能证明随工程资料归档。</p></article></body></html>`,
  "/news/dup": `<html><head><title>重复内容页</title></head>
    <body><article><h1>外墙保温施工要点</h1>
    <p>外墙保温施工应控制粘结面积率，燃烧性能证明随工程资料归档。</p></article></body></html>`,
  "/blocked": `<html><head><title>屏蔽页</title></head><body><p>外墙保温 不应被采集</p></body></html>`,
  "/goto-internal": ""
};

const fixture = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("User-agent: *\nDisallow: /blocked\nCrawl-delay: 0\n");
    return;
  }
  if (url === "/missing") {
    res.writeHead(404, { "content-type": "text/html" });
    res.end("<html><body>not found</body></html>");
    return;
  }
  if (url === "/file.pdf") {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.end("%PDF-1.4");
    return;
  }
  if (url === "/goto-internal") {
    res.writeHead(302, { location: `http://127.0.0.1:1/inside` });
    res.end();
    return;
  }
  const html = FIXTURE_HTML[url as keyof typeof FIXTURE_HTML];
  if (!html) {
    res.writeHead(404, { "content-type": "text/html" });
    res.end("missing");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
});
await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
const fixturePort = (fixture.address() as { port: number }).port;
const fixtureOrigin = `http://127.0.0.1:${fixturePort}`;
console.log(`夹具站点：${fixtureOrigin}`);

const SKILL = `## 抓取页面
- /news/*

## 关键词
外墙保温、燃烧性能

## 提取字段
标题、发布日期、正文

## 忽略内容
/old`;

// ---------------------------------------------------------------- 1. SSRF / 非法 URL
{
  const res = await inject("POST", "/api/v1/platform/collection/site/tasks", adminToken, {
    name: "内网地址",
    sourceUrl: `http://127.0.0.1:${fixturePort}/`,
    skillMarkdown: SKILL
  });
  record("非法 URL：内网地址被拒绝", res.body.success === false && res.body.error?.code === 400,
    JSON.stringify(res.body.error ?? res.body.data));
}
{
  const res = await inject("POST", "/api/v1/platform/collection/site/tasks", adminToken, {
    name: "非法协议",
    sourceUrl: "ftp://example.com/a",
    skillMarkdown: SKILL
  });
  record("非法 URL：ftp 协议被拒绝", res.statusCode === 400 || res.body.success === false,
    `http=${res.statusCode}`);
}
{
  const res = await inject("POST", "/api/v1/platform/collection/site/tasks", adminToken, {
    name: "缺 Skill",
    sourceUrl: `${fixtureOrigin}/`,
    skillMarkdown: ""
  });
  record("表单校验：Skill 必填", res.body.success === false, JSON.stringify(res.body.error ?? {}).slice(0, 160));
}

// ---------------------------------------------------------------- 2. 允许白名单后创建任务
process.env.COLLECTION_SITE_ALLOW_PRIVATE_HOSTS = `127.0.0.1:${fixturePort}`;
const created = await inject("POST", "/api/v1/platform/collection/site/tasks", adminToken, {
  name: "省厅公告采集",
  sourceUrl: `${fixtureOrigin}/`,
  skillMarkdown: SKILL,
  remark: "01 模块验收",
  limits: { maxPages: 8, maxDepth: 2, minIntervalMs: 200 }
});
const taskId = created.body.data?.id as string;
record("创建采集任务", Boolean(taskId) && created.body.data?.visibility === "PRIVATE",
  `id=${taskId} visibility=${created.body.data?.visibility} ai=${created.body.data?.aiQueryEnabled}`);

// ---------------------------------------------------------------- 3. 执行（真实路由 + 队列替身）
const runRes = await inject("POST", `/api/v1/platform/collection/site/tasks/${taskId}/run`, adminToken);
const runId = runRes.body.data?.runId as string;
const execTaskId = runRes.body.data?.taskId as string;
record("发起采集（入队）", Boolean(runId) && Boolean(execTaskId) && queuedJobs.length === 1,
  `runId=${runId} execTaskId=${execTaskId} queued=${queuedJobs.length}`);

const crawl = await runSiteCollection({ db: app.db }, { runId, taskId: execTaskId, sourceId: taskId });
record("Worker 真实采集完成", crawl.status === "PARTIAL",
  JSON.stringify(crawl));

const detail = await inject("GET", `/api/v1/platform/collection/site/tasks/${taskId}`, adminToken);
const latest = detail.body.data?.latestRun;
record("运行详情：进度与统计", latest?.successCount === 2 && latest?.failedCount >= 2 && latest?.duplicateCount === 1,
  `processed=${latest?.processedCount} discovered=${latest?.discoveredCount} success=${latest?.successCount} failed=${latest?.failedCount} dup=${latest?.duplicateCount} status=${latest?.status}`);

const recordsRes = await inject("GET", `/api/v1/platform/collection/site/records?sourceId=${taskId}&page=1&pageSize=50`, adminToken);
const records = (recordsRes.body.data?.items ?? []) as Array<Record<string, any>>;
const successRecord = records.find((item) => item.runStatus === "SUCCESS" && item.url.endsWith("/news/1"));
const failedRecord = records.find((item) => item.runStatus === "FAILED" && item.url.endsWith("/missing"));
record("结果表：成功记录含发布日期证据", Boolean(successRecord?.publishedAt),
  `publishedAt=${successRecord?.publishedAt} title=${successRecord?.title}`);
record("结果表：失败记录可见且带原因", Boolean(failedRecord?.failureReason),
  `reason=${failedRecord?.failureReason}`);
record("去重：重复正文只入库一次", records.filter((item) => item.runStatus === "SUCCESS").length === 2,
  `successRows=${records.filter((item) => item.runStatus === "SUCCESS").length}`);

const blockedRow = records.find((item) => item.url.endsWith("/blocked"));
record("robots.txt 拦截", Boolean(blockedRow?.failureReason?.includes("robots")),
  `reason=${blockedRow?.failureReason ?? "未记录"}`);
const redirectRow = records.find((item) => item.url.endsWith("/goto-internal"));
record("重定向到非授权地址被拒绝", Boolean(redirectRow?.failureReason),
  `reason=${redirectRow?.failureReason ?? "未记录"}`);

const statsRes = await inject("GET", `/api/v1/platform/collection/site/tasks/${taskId}/stats?days=14`, adminToken);
const stats = statsRes.body.data as {
  totals?: { records?: number; recordsSuccess?: number; recordsFailed?: number; runs?: number; duplicates?: number };
  trend?: Array<{ date: string; success: number; failed: number }>;
  keywords?: Array<{ keyword: string; count: number }>;
};
const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
record("单任务看板：统计/趋势/关键词",
  stats?.totals?.recordsSuccess === 2
  && (stats?.totals?.recordsFailed ?? 0) >= 2
  && stats?.trend?.length === 14
  && stats.trend.some((item) => item.date === today && item.success === 2)
  && (stats?.keywords?.length ?? 0) >= 2,
  `success=${stats?.totals?.recordsSuccess} failed=${stats?.totals?.recordsFailed} runs=${stats?.totals?.runs} trendDays=${stats?.trend?.length} keywords=${stats?.keywords?.map((item) => item.keyword).join("/")}`);

// ---------------------------------------------------------------- 4. 非授权访问
{
  const res = await inject("GET", "/api/v1/platform/collection/site/tasks", normalToken);
  record("非超级管理员访问 B 端采集被拒绝", res.body.success === false,
    `http=${res.statusCode} code=${res.body.error?.code}`);
}
{
  const res = await inject("GET", `/api/v1/platform/collection/site/tasks/${taskId}`, normalToken);
  record("非授权读取任务详情被拒绝", res.body.success === false, `code=${res.body.error?.code}`);
}
{
  const res = await inject("GET", `/api/v1/platform/collection/site/records?sourceId=${taskId}`, normalToken);
  record("非授权读取采集记录被拒绝", res.body.success === false, `code=${res.body.error?.code}`);
}

// ---------------------------------------------------------------- 5. AI 查询开关
{
  const cUser = { id: randomUUID(), role: "NORMAL_USER" as const, channelType: null, adminLoginEnabled: false, clientType: "C_APP" as const, permissionCodes: [] };
  const before = await searchCollectedRecords({ db: app.db }, cUser, { query: "外墙保温" });
  record("默认关闭时 C 端检索不到", before.records.length === 0, `hits=${before.records.length}`);

  const aiRes = await inject("PUT", `/api/v1/platform/collection/site/tasks/${taskId}/ai-settings`, adminToken, {
    aiQueryEnabled: true,
    visibility: "AUTHENTICATED"
  });
  record("开启 AI 查询", aiRes.body.data?.aiQueryEnabled === true && aiRes.body.data?.visibility === "AUTHENTICATED",
    `visibility=${aiRes.body.data?.visibility}`);

  const after = await searchCollectedRecords({ db: app.db }, cUser, { query: "外墙保温" });
  record("C 端检索到采集结果", after.records.length === 2 && after.records.every((item) => item.sourceType === "COLLECTED_WEB"),
    `hits=${after.records.length} trust=${after.records[0]?.trust}`);

  const withDate = await searchCollectedRecords({ db: app.db }, cUser, {
    query: "外墙保温",
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-12-31T00:00:00.000Z",
    limit: 1
  });
  record("检索支持日期与条数限制", withDate.records.length === 1, `hits=${withDate.records.length}`);

  const otherB = { id: randomUUID(), role: "NORMAL_USER" as const, channelType: null, adminLoginEnabled: true, clientType: "B_ADMIN" as const, permissionCodes: [] };
  const privateView = await searchCollectedRecords({ db: app.db }, otherB, { query: "外墙保温" });
  record("无记录权限的 B 端账号不能越权读取", privateView.records.length === 0, `hits=${privateView.records.length}`);

  await inject("PUT", `/api/v1/platform/collection/site/tasks/${taskId}/ai-settings`, adminToken, {
    aiQueryEnabled: true,
    visibility: "PRIVATE"
  });
  const privateAgain = await searchCollectedRecords({ db: app.db }, cUser, { query: "外墙保温" });
  record("可见范围收紧为私有后 C 端立即失效", privateAgain.records.length === 0, `hits=${privateAgain.records.length}`);
}

// ---------------------------------------------------------------- 6. 取消与重试
const cancelRunRes = await inject("POST", `/api/v1/platform/collection/site/tasks/${taskId}/run`, adminToken);
const cancelRunId = cancelRunRes.body.data?.runId as string;
const cancelExecTaskId = cancelRunRes.body.data?.taskId as string;
const cancelPromise = runSiteCollection({ db: app.db }, { runId: cancelRunId, taskId: cancelExecTaskId, sourceId: taskId });
const cancelTimer = setTimeout(() => {
  void app.db.update(collectionRuns).set({ cancelRequestedAt: new Date() }).where(eq(collectionRuns.id, cancelRunId))
    .then(() => console.log("DEBUG cancel requested"));
}, 150);
const cancelResult = await cancelPromise;
clearTimeout(cancelTimer);
const [cancelRow] = await app.db.select({ cancelRequestedAt: collectionRuns.cancelRequestedAt, status: collectionRuns.status })
  .from(collectionRuns).where(eq(collectionRuns.id, cancelRunId)).limit(1);
record("运行取消", cancelResult.status === "CANCELLED",
  `processed=${cancelResult.processedCount} db=${JSON.stringify(cancelRow)} result=${cancelResult.status}`);

const retryRes = await inject("POST", `/api/v1/platform/collection/site/runs/${cancelRunId}/retry`, adminToken);
record("失败/取消重试生成新运行", Boolean(retryRes.body.data?.runId) && retryRes.body.data?.runId !== cancelRunId,
  `newRun=${retryRes.body.data?.runId}`);

// ---------------------------------------------------------------- 7. 审计与隔离声明
{
  const auditRes = await inject("GET", `/api/v1/platform/collection/site/tasks?page=1&pageSize=10`, adminToken);
  record("任务列表接口可用", Array.isArray(auditRes.body.data?.items) && auditRes.body.data.items.length >= 1,
    `total=${auditRes.body.data?.total}`);
}

await app.close();
fixture.close();
await adminClient.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${dbName}' and pid <> pg_backend_pid()`);
await adminClient.unsafe(`drop database "${dbName}"`);
await adminClient.end();

const failed = results.filter((item) => item.status === "FAIL");
console.log(`\n===== 汇总：${results.length - failed.length}/${results.length} PASS =====`);
if (failed.length > 0) {
  console.log(failed.map((item) => `- ${item.step}: ${item.detail}`).join("\n"));
  process.exitCode = 1;
}
