/**
 * 真实站点采集冒烟（隔离库）：验证给定 Skill 在真实政府站点上的发现/抽取/日期证据/去重。
 * 只抓 1 个栏目列表 + 少量正文页（受 maxPages / minInterval 限制），结束即删库。
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const START_URL = process.env.SMOKE_URL ?? "https://dohurd.ah.gov.cn/wjgk/tzgg/index.html";
const MAX_PAGES = Number(process.env.SMOKE_MAX_PAGES ?? 5);
const SCOPE = process.env.SMOKE_SCOPE ?? "/wjgk/tzgg/";
const SKILL = `# 安徽省住建厅 · 栏目采集

## 抓取页面
- ${SCOPE}

## 关键词
保温、节能、外墙、标准、规范

## 提取字段
标题、发布日期（页面标注）、信息来源、正文

## 忽略内容
- print
`;

const baseUrl = process.env.DATABASE_URL!;
const dbName = `vicp_mod01_real_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const isolatedUrl = (() => {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
})();
const admin = postgres(baseUrl, { max: 1 });
await admin.unsafe(`create database "${dbName}"`);
console.log(`隔离库：${dbName}`);

process.env.DATABASE_URL = isolatedUrl;
process.env.NODE_ENV = "test";
process.env.REDIS_URL = "redis://127.0.0.1:6399";
process.env.COLLECTION_SITE_MIN_INTERVAL_MS = "1200";

const migClient = postgres(isolatedUrl, { max: 1 });
await migrate(drizzle(migClient), { migrationsFolder: "drizzle" });
await migClient.end();

const { createDatabase } = await import("../src/db/client.js");
const { loadEnv } = await import("../src/config/env.js");
const { collectionSources, collectionTasks, collectionRuns, collectionRecords, users } = await import("../src/db/schema.js");
const { runSiteCollection } = await import("../src/modules/collection/site/collection-site.crawler.js");
const { searchCollectedRecords } = await import("../src/modules/collection/site/collection-search.service.js");
const { eq } = await import("drizzle-orm");

const env = loadEnv();
const { db, client } = createDatabase(env);

const [owner] = await db.insert(users).values({
  email: `mod01-real-${dbName}@example.invalid`,
  displayName: "真实站点冒烟",
  role: "SUPER_ADMIN",
  adminLoginEnabled: true
}).returning();

const [source] = await db.insert(collectionSources).values({
  name: "安徽省住建厅 · 通知公告",
  sourceUrl: START_URL,
  mode: "AUTO",
  kind: "SITE",
  enabled: true,
  skillMarkdown: SKILL,
  remark: "真实站点冒烟",
  aiQueryEnabled: true,
  visibility: "AUTHENTICATED",
  limitsJson: { maxPages: MAX_PAGES, maxDepth: 1, maxBytesPerPage: 2 * 1024 * 1024, maxTotalBytes: 10 * 1024 * 1024, maxDurationMs: 120_000, minIntervalMs: 1200 },
  createdById: owner!.id
}).returning();

const [task] = await db.insert(collectionTasks).values({
  sourceId: source!.id,
  name: source!.name,
  sourceUrl: START_URL,
  mode: "MANUAL",
  status: "PENDING",
  createdById: owner!.id
}).returning();

const [run] = await db.insert(collectionRuns).values({
  sourceId: source!.id,
  taskId: task!.id,
  runType: "COLLECTION",
  status: "RUNNING",
  maxPages: MAX_PAGES,
  maxSteps: MAX_PAGES * 4,
  createdById: owner!.id
}).returning();

const result = await runSiteCollection({ db }, { runId: run!.id, taskId: task!.id, sourceId: source!.id });
console.log("采集结果：", JSON.stringify(result));

const rows = await db.select({
  title: collectionRecords.title,
  url: collectionRecords.url,
  publishedAt: collectionRecords.publishedAt,
  runStatus: collectionRecords.runStatus,
  failureReason: collectionRecords.failureReason,
  summary: collectionRecords.summary,
  evidence: collectionRecords.rawDataJson
}).from(collectionRecords).where(eq(collectionRecords.sourceId, source!.id));

console.log(`\n记录数：${rows.length}`);
for (const row of rows) {
  const evidence = (row.evidence as { publishedEvidence?: string | null; relevanceReason?: string } | null) ?? {};
  console.log([
    `- [${row.runStatus}] ${row.title.slice(0, 48)}`,
    `  url=${row.url}`,
    `  publishedAt=${row.publishedAt ? row.publishedAt.toISOString() : "—"} evidence=${evidence.publishedEvidence ?? "—"} reason=${evidence.relevanceReason ?? "—"}`,
    `  summary=${(row.summary ?? row.failureReason ?? "").slice(0, 60)}`
  ].join("\n"));
}

const cUser = { id: randomUUID(), role: "NORMAL_USER" as const, channelType: null, adminLoginEnabled: false, clientType: "C_APP" as const, permissionCodes: [], app: "CLIENT" as const };
for (const query of ["保温", "建造师"]) {
  const hits = await searchCollectedRecords({ db }, cUser, { query, limit: 3 });
  console.log(`\nC 端 AI 检索「${query}」命中：${hits.records.length}`);
  for (const hit of hits.records) {
    console.log(`  · ${hit.title.slice(0, 40)} | ${hit.sourceUrl} | publishedAt=${hit.publishedAt ?? "—"} | ${hit.trust}`);
  }
}

await client.end();
await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${dbName}' and pid <> pg_backend_pid()`);
await admin.unsafe(`drop database "${dbName}"`);
await admin.end();
console.log(`\n隔离库已删除：${dbName}`);
