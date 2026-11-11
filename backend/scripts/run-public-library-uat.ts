/**
 * 模块03 独立公开文库：真实隔离验收。
 *
 * 环境：随机临时库 + 随机 Redis 前缀 + OSS 独立前缀 + 真实 HTTP（本机随机端口）+ 真实 DeepSeek。
 * 不写生产业务数据、不改知识库发布状态、不迁移生产库、不部署。
 *
 * 覆盖：
 * 1. B 端上传真实 PDF / DOCX → 保存 → 上架；
 * 2. C 端列表 / 详情 / 预览 / 下载（真实 OSS 签名 URL 可访问，且带过期秒数）；
 * 3. 下架后 C 端列表 / 详情 / 下载全部不可读；
 * 4. 跨权限：C 端令牌访问 B 端接口、非超级管理员访问平台接口均拒绝；
 * 5. 过期签名：用已过期 TTL 重新签名后访问 OSS 应被拒绝（证明签名有时效）；
 * 6. 文库独有测试文本问小格：真实 SSE 回答不引用文库资料，knowledge_* 仍为 0；
 * 7. 旧知识库不退化：源库 knowledge_documents / versions / chunks 计数前后一致。
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, count, eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { Redis } from "ioredis";
import { Queue } from "bullmq";
import OSS from "ali-oss";
import * as s from "../src/db/schema.js";
import { env } from "../src/config/env.js";
import { authPlugin } from "../src/plugins/auth.js";
import { errorHandlerPlugin } from "../src/plugins/error-handler.js";
import { fileRoutes } from "../src/modules/files/files.routes.js";
import { publicLibraryAdminRoutes, publicLibraryClientRoutes } from "../src/modules/public-library/public-library.routes.js";
import { QUEUE_NAMES, closeQueues, type AppQueues } from "../src/queues/queues.js";
import { sendTurn } from "../tests/uat/sse.js";

const out = path.resolve(process.env.LIBRARY_UAT_OUTPUT ?? "docs/ai/evidence/public-library-2026-10-24");
await mkdir(out, { recursive: true });

/** 文库独有标记文本：只出现在本次上传的 PDF/DOCX 中，用于验证 AI 不会检索到 */
const MARKER = `LIBONLY-${randomUUID().slice(0, 8).toUpperCase()}-文独库标记`;

const report: Record<string, unknown> = {
  scope: "真实隔离库 + 真实 OSS + 真实 HTTP/SSE + 当前正式模型；公开文库独立域",
  marker: MARKER,
  startedAt: new Date().toISOString(),
  steps: [] as Array<Record<string, unknown>>,
  permissions: [] as Array<Record<string, unknown>>,
  notRun: [] as string[]
};
const sanitize = (value: unknown): unknown => {
  if (typeof value === "string" && /^https?:\/\//.test(value)) return "[SIGNED_URL_REDACTED]";
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !/^(authorization|accessToken|refreshToken|apiKey|password)$/i.test(key))
      .map(([key, item]) => [key, sanitize(item)]));
  }
  return value;
};
const save = async (name: string, value: unknown) =>
  writeFile(path.join(out, name), `${JSON.stringify(sanitize(value), null, 2)}\n`);
const step = async (name: string, detail: Record<string, unknown>) => {
  (report.steps as Array<Record<string, unknown>>).push({ name, at: new Date().toISOString(), ...detail });
  await save("report.json", report);
};

// ---------------------------------------------------------------- 最小 PDF / DOCX 生成

/** 生成仅含标记文本的最小合法 PDF（单页，Helvetica） */
function buildPdf(text: string): Buffer {
  const objects: string[] = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  objects.push("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n");
  const stream = `BT /F1 18 Tf 60 760 Td (${text.replace(/[()\\]/g, "")}) Tj ET\n`;
  objects.push(`4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`);
  objects.push("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, "binary");
}

/** 生成最小合法 DOCX（ZIP + word/document.xml），用 fflate 打包 */
async function buildDocx(text: string): Promise<Buffer> {
  const { zipSync, strToU8 } = await import("fflate");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>${text}</w:t></w:r></w:p>
</w:body></w:document>`)
  };
  return Buffer.from(zipSync(files));
}

// ---------------------------------------------------------------- 环境

const id = randomUUID().replaceAll("-", "");
const databaseName = `vicp_lib_uat_${id}`;
const prefix = `vicp-lib-uat-${id}`;
const adminUrl = process.env.LIBRARY_UAT_DATABASE_ADMIN_URL || env.DATABASE_URL;
const sourceUrl = process.env.LIBRARY_UAT_CONFIG_DATABASE_URL || env.DATABASE_URL;

const admin = postgres(adminUrl, { max: 1, connect_timeout: 8, onnotice: () => {} });
const sourceClient = postgres(sourceUrl, { max: 1, connect_timeout: 8, onnotice: () => {}, connection: { options: "-c default_transaction_read_only=on" } });
const source = drizzle(sourceClient, { schema: s });
const ossClient = new OSS({
  region: env.OSS_REGION,
  accessKeyId: env.STORAGE_ACCESS_KEY,
  accessKeySecret: env.STORAGE_SECRET_KEY,
  bucket: env.STORAGE_BUCKET,
  endpoint: env.OSS_ENDPOINT,
  secure: true,
  internal: env.OSS_INTERNAL
});

let client: ReturnType<typeof postgres> | undefined;
let db: ReturnType<typeof drizzle<typeof s>> | undefined;
let app: ReturnType<typeof Fastify> | undefined;
let baseUrl = "";
let rawRedis: Redis | undefined;
let redis: Redis | undefined;
let queues: AppQueues | undefined;
let createdDatabase = false;
const createdObjects: string[] = [];
let adminToken = "";
let clientToken = "";

const cleanupFailures: string[] = [];
async function cleanup() {
  await app?.close().catch(() => cleanupFailures.push("关闭测试 API 失败"));
  if (queues) {
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true }).catch(() => undefined);
    await closeQueues(queues).catch(() => cleanupFailures.push("关闭测试队列失败"));
  }
  if (rawRedis?.status === "ready") {
    let cursor = "0";
    do {
      const result = await rawRedis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 200);
      cursor = result[0];
      if (result[1].length) await rawRedis.del(...result[1]);
    } while (cursor !== "0");
  }
  rawRedis?.disconnect();
  redis?.disconnect();
  for (const key of createdObjects) await ossClient.delete(key).catch(() => cleanupFailures.push(`删除对象 ${key} 失败`));
  if (client) await client.end({ timeout: 5 }).catch(() => undefined);
  await sourceClient.end({ timeout: 5 }).catch(() => undefined);
  if (createdDatabase) {
    assert(/^vicp_lib_uat_[a-f0-9]{32}$/.test(databaseName));
    await admin.unsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`).catch(() => cleanupFailures.push("删除临时库失败"));
  }
  await admin.end({ timeout: 5 }).catch(() => undefined);
}

async function api(route: string, options: { token?: string, body?: unknown, method?: "GET" | "POST" | "PATCH" | "DELETE" } = {}) {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" })
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json() as any;
  return { http: response.status, ...body };
}

function mustSucceed(result: any, label: string) {
  if (!result.success) throw new Error(`${label} 失败：${result.error?.code} ${result.error?.message}`);
  return result.data;
}

async function main() {
  // 源库只读快照：用于证明旧知识库不退化
  const [before] = await source.select({
    documents: count(),
  }).from(s.knowledgeDocuments);
  const beforeChunks = (await source.select({ value: count() }).from(s.knowledgeChunks))[0]!.value;
  const beforeVersions = (await source.select({ value: count() }).from(s.knowledgeDocumentVersions))[0]!.value;
  await sourceClient.end({ timeout: 5 });

  await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
  createdDatabase = true;
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  client = postgres(url.toString(), { max: 6, connect_timeout: 8, onnotice: () => {} });
  db = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });

  // 复制正式 AI 运行配置（只读来源），使 SSE 使用当前正式模型
  const providers = await (async () => {
    const readOnly = postgres(sourceUrl, { max: 1, connect_timeout: 8, onnotice: () => {}, connection: { options: "-c default_transaction_read_only=on" } });
    const readDb = drizzle(readOnly, { schema: s });
    const result = {
      providers: await readDb.select().from(s.aiProviders),
      models: await readDb.select().from(s.aiModels),
      scenes: await readDb.select().from(s.aiScenes),
      prompts: await readDb.select().from(s.prompts),
      versions: await readDb.select().from(s.promptVersions)
    };
    await readOnly.end({ timeout: 5 });
    return result;
  })();
  const chatScene = providers.scenes.find(row => row.code === "general_chat" && row.enabled);
  assert(chatScene, "general_chat 场景未启用，无法做真实 SSE 验证");
  assert(providers.models.some(row => row.id === chatScene.defaultModelId && row.enabled && row.lastTestStatus === "PASSED"), "正式聊天模型未通过准入测试");

  await db.delete(s.promptVersions);
  await db.delete(s.prompts);
  await db.delete(s.aiScenes);
  if (providers.providers.length) await db.insert(s.aiProviders).values(providers.providers.map(row => ({ ...row, createdById: null, updatedById: null })));
  if (providers.models.length) await db.insert(s.aiModels).values(providers.models);
  if (providers.scenes.length) await db.insert(s.aiScenes).values(providers.scenes.map(row => ({ ...row, promptId: null })));
  if (providers.prompts.length) await db.insert(s.prompts).values(providers.prompts.map(row => ({ ...row, activeVersionId: null })));
  if (providers.versions.length) await db.insert(s.promptVersions).values(providers.versions.map(row => ({ ...row, createdById: null, publishedById: null })));
  for (const row of providers.prompts) await db.update(s.prompts).set({ activeVersionId: row.activeVersionId }).where(eq(s.prompts.id, row.id));
  for (const row of providers.scenes) await db.update(s.aiScenes).set({ promptId: row.promptId }).where(eq(s.aiScenes.id, row.id));

  // 权限种子：只写本次验收需要的公开文库权限码
  const permissionCodes = ["system:library:list", "system:library:add", "system:library:edit", "system:library:remove", "system:library:publish"];
  for (const code of permissionCodes) {
    await db.insert(s.permissions).values({
      code,
      name: code,
      resource: "public_library",
      action: code.split(":").at(-1) ?? "list"
    }).onConflictDoNothing();
  }

  rawRedis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 3000, retryStrategy: () => null });
  redis = new Redis(env.REDIS_URL, { lazyConnect: true, keyPrefix: `${prefix}:app:`, maxRetriesPerRequest: 1, connectTimeout: 3000, retryStrategy: () => null });
  rawRedis.on("error", () => {}); redis.on("error", () => {});
  await Promise.all([rawRedis.connect(), redis.connect()]);

  const { createObjectStorage } = await import("../src/storage/index.js");
  const storage = createObjectStorage(env);
  const queueDefaults = { connection: rawRedis, prefix, defaultJobOptions: { removeOnComplete: true, removeOnFail: true } };
  queues = {
    documentProcessing: new Queue(QUEUE_NAMES.DOCUMENT_PROCESSING, queueDefaults),
    reportGeneration: new Queue(QUEUE_NAMES.REPORT_GENERATION, queueDefaults),
    maintenance: new Queue(QUEUE_NAMES.MAINTENANCE, queueDefaults),
    aiTitleGeneration: new Queue(QUEUE_NAMES.AI_TITLE_GENERATION, queueDefaults),
    aiConversationMaintenance: new Queue(QUEUE_NAMES.AI_CONVERSATION_MAINTENANCE, queueDefaults),
    thermalImport: new Queue(QUEUE_NAMES.THERMAL_IMPORT, queueDefaults),
    collectionFetch: new Queue(QUEUE_NAMES.COLLECTION_FETCH, queueDefaults),
    pageRecognition: new Queue(QUEUE_NAMES.PAGE_RECOGNITION, queueDefaults)
  };
  for (const queue of Object.values(queues)) queue.on("error", () => {});

  app = Fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("db", db);
  app.decorate("sqlClient", client);
  app.decorate("redis", redis);
  app.decorate("queues", queues);
  app.decorate("storage", storage);
  await app.register(errorHandlerPlugin);
  await app.register(authPlugin);
  await app.register(fileRoutes, { prefix: "/api/v1/files" });
  await app.register(publicLibraryAdminRoutes, { prefix: "/api/v1/platform/library" });
  await app.register(publicLibraryClientRoutes, { prefix: "/api/v1/client" });
  const { aiRoutes } = await import("../src/modules/ai/ai.routes.js");
  await app.register(aiRoutes, { prefix: "/api/v1/ai" });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });

  // 用户：超级管理员（B）+ 普通用户（C）
  const [adminUser] = await db.insert(s.users).values({
    displayName: "公开文库验收管理员",
    role: "SUPER_ADMIN",
    adminLoginEnabled: true,
    status: "ACTIVE"
  }).returning();
  await db.insert(s.userAppAccess).values({ userId: adminUser!.id, app: "ADMIN", role: "SUPER_ADMIN", status: "ACTIVE" });
  adminToken = app.jwt.sign({
    sub: adminUser!.id, tokenType: "access", clientType: "B_ADMIN", aud: "admin", role: "SUPER_ADMIN", jti: randomUUID()
  }, { expiresIn: "2h" });

  const [clientUser] = await db.insert(s.users).values({
    displayName: "公开文库验收读者",
    role: "NORMAL_USER",
    adminLoginEnabled: false,
    status: "ACTIVE"
  }).returning();
  await db.insert(s.userAppAccess).values({ userId: clientUser!.id, app: "CLIENT", role: "NORMAL_USER", status: "ACTIVE" });
  clientToken = app.jwt.sign({
    sub: clientUser!.id, tokenType: "access", clientType: "C_APP", aud: "client", role: "NORMAL_USER", jti: randomUUID()
  }, { expiresIn: "2h" });

  await step("setup", { database: databaseName, redisPrefix: prefix, model: providers.models.find(row => row.id === chatScene.defaultModelId)?.modelId });

  // ---------------------------------------------------------------- 1. B 端上传真实 PDF / DOCX

  async function uploadToLibrary(kind: "file" | "cover", fileName: string, mimeType: string, payload: Buffer) {
    const intent = mustSucceed(await api("/api/v1/platform/library/upload-intents", {
      token: adminToken,
      body: { kind, fileName, mimeType, sizeBytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex") }
    }), `创建 ${fileName} 上传凭证`);
    const put = await fetch(intent.uploadUrl, { method: "PUT", headers: intent.headers, body: payload, signal: AbortSignal.timeout(60_000) });
    assert(put.ok, `${fileName} OSS 直传失败：HTTP ${put.status}`);
    const key = new URL(intent.uploadUrl).pathname.replace(/^\//, "");
    createdObjects.push(decodeURIComponent(key));
    const completed = mustSucceed(await api(`/api/v1/files/${intent.fileId}/complete`, { token: adminToken, body: {} }), `${fileName} 完成上传`);
    return { fileId: completed.fileId as string, status: completed.status as string };
  }

  const pdfBytes = buildPdf(`VICP public library acceptance ${MARKER}`);
  const docxBytes = await buildDocx(`VICP public library acceptance ${MARKER}`);
  const pdfUpload = await uploadToLibrary("file", "公开文库验收图集.pdf", "application/pdf", pdfBytes);
  assert.equal(pdfUpload.status, "READY", "PDF 上传后应为 READY（不进解析队列）");
  const docxUpload = await uploadToLibrary("file", "公开文库验收技术方案.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docxBytes);
  assert.equal(docxUpload.status, "READY", "DOCX 上传后应为 READY（不进解析队列）");

  const [pdfRow] = await db.select().from(s.files).where(eq(s.files.id, pdfUpload.fileId));
  assert.equal(pdfRow!.purpose, "PUBLIC_LIBRARY");
  assert.equal(pdfRow!.status, "READY");
  // 关键：没有任何解析任务被创建
  const tasks = await db.select().from(s.asyncTasks);
  assert.equal(tasks.length, 0, "公开文库上传不应创建解析任务");
  const parsingJobs = await db.select().from(s.parsingJobs);
  assert.equal(parsingJobs.length, 0, "公开文库上传不应创建 ParsingJob");
  await step("upload", {
    pdf: { fileId: pdfUpload.fileId, status: pdfUpload.status, sizeBytes: pdfBytes.length, purpose: pdfRow!.purpose },
    docx: { fileId: docxUpload.fileId, status: docxUpload.status, sizeBytes: docxBytes.length },
    asyncTasks: tasks.length,
    parsingJobs: parsingJobs.length
  });

  // 分类 + 两个条目（PDF 直接上架、DOCX 先草稿）
  const category = mustSucceed(await api("/api/v1/platform/library/categories", {
    token: adminToken,
    body: { code: `atlas-${id.slice(0, 6)}`, name: "验收图集分类", sortOrder: 1 }
  }), "创建分类").category;

  const pdfDoc = mustSucceed(await api("/api/v1/platform/library/documents", {
    token: adminToken,
    body: {
      title: "公开文库验收图集（PDF）",
      categoryId: category.id,
      summary: "仅用于模块03公开文库验收，不进入知识库",
      fileId: pdfUpload.fileId,
      region: "华北",
      year: 2026,
      sortOrder: 1
    }
  }), "创建 PDF 文库条目").document;
  assert.equal(pdfDoc.status, "DRAFT");

  const docxDoc = mustSucceed(await api("/api/v1/platform/library/documents", {
    token: adminToken,
    body: { title: "公开文库验收技术方案（DOCX）", categoryId: category.id, fileId: docxUpload.fileId, sortOrder: 2 }
  }), "创建 DOCX 文库条目").document;

  // ---------------------------------------------------------------- 2. 上架 → C 端可读

  const published = mustSucceed(await api(`/api/v1/platform/library/documents/${pdfDoc.id}/publish`, { token: adminToken, body: {} }), "上架 PDF").document;
  assert.equal(published.status, "PUBLISHED");
  mustSucceed(await api(`/api/v1/platform/library/documents/${docxDoc.id}/publish`, { token: adminToken, body: {} }), "上架 DOCX");

  const list = mustSucceed(await api("/api/v1/client/library/documents", { token: clientToken }), "C 端列表");
  assert.equal(list.total, 2, "C 端应看到两份已上架资料");
  const detail = mustSucceed(await api(`/api/v1/client/library/documents/${pdfDoc.id}`, { token: clientToken }), "C 端详情").document;
  assert.equal(detail.title, "公开文库验收图集（PDF）");
  assert.equal(detail.categoryName, "验收图集分类");

  const facets = mustSucceed(await api("/api/v1/client/library/facets", { token: clientToken }), "C 端筛选维度");
  assert(facets.regions.includes("华北"));
  assert(facets.years.includes(2026));

  // 真实签名 URL：能下载到原始字节，且响应头带过期参数
  const preview = mustSucceed(await api(`/api/v1/client/library/documents/${pdfDoc.id}/preview-url`, { token: clientToken }), "C 端预览地址");
  assert.equal(preview.mode, "INLINE");
  assert.equal(preview.expiresIn, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
  const previewResponse = await fetch(preview.url, { signal: AbortSignal.timeout(30_000) });
  assert(previewResponse.ok, `预览签名 URL 不可用：HTTP ${previewResponse.status}`);
  const previewBytes = Buffer.from(await previewResponse.arrayBuffer());
  assert.equal(previewBytes.length, pdfBytes.length, "预览内容长度应与上传文件一致");
  assert(previewBytes.subarray(0, 5).toString() === "%PDF-", "预览内容应为真实 PDF");

  const download = mustSucceed(await api(`/api/v1/client/library/documents/${pdfDoc.id}/download-url`, { token: clientToken }), "C 端下载地址");
  const downloadResponse = await fetch(download.url, { signal: AbortSignal.timeout(30_000) });
  assert(downloadResponse.ok, `下载签名 URL 不可用：HTTP ${downloadResponse.status}`);
  const downloadBytes = Buffer.from(await downloadResponse.arrayBuffer());
  assert.equal(createHash("sha256").update(downloadBytes).digest("hex"), createHash("sha256").update(pdfBytes).digest("hex"), "下载内容 SHA-256 应与上传一致");
  const disposition = downloadResponse.headers.get("content-disposition") ?? "";
  assert(/attachment/i.test(disposition), "下载应使用 attachment 处置");

  // DOCX：预览返回 DOWNLOAD 模式（Word 不能内联）
  const docxPreview = mustSucceed(await api(`/api/v1/client/library/documents/${docxDoc.id}/preview-url`, { token: clientToken }), "DOCX 预览地址");
  assert.equal(docxPreview.mode, "DOWNLOAD", "DOCX 预览应为下载模式");

  // 第二次下载：签名由服务端重新签发。OSS 签名粒度为秒，同秒内签名值相同属正常，
  // 因此这里断言「每次请求都拿到带 Expires 的新签名、过期时间落在本次 TTL 窗口内」，
  // 并在跨秒后验证 Expires 确实推进（证明不是缓存/永久地址）。
  const downloadAgain = mustSucceed(await api(`/api/v1/client/library/documents/${pdfDoc.id}/download-url`, { token: clientToken }), "C 端再次下载地址");
  const expiresOf = (url: string) => Number(new URL(url).searchParams.get("Expires"));
  const firstExpires = expiresOf(download.url);
  const secondExpires = expiresOf(downloadAgain.url);
  assert(Number.isFinite(firstExpires) && Number.isFinite(secondExpires), "签名地址必须带 Expires");
  const ttl = env.STORAGE_PRESIGN_EXPIRES_SECONDS;
  const nowSeconds = Math.floor(Date.now() / 1000);
  assert(Math.abs(firstExpires - (nowSeconds + ttl)) <= 5, `签名过期时间应在当前 + ${ttl}s 附近`);
  await new Promise(resolve => setTimeout(resolve, 1200));
  const downloadThird = mustSucceed(await api(`/api/v1/client/library/documents/${pdfDoc.id}/download-url`, { token: clientToken }), "跨秒再次下载地址");
  const thirdExpires = expiresOf(downloadThird.url);
  assert(thirdExpires > secondExpires, "跨秒重新签发应推进 Expires，证明不是缓存的永久地址");

  await step("publish-and-read", {
    publishedStatus: published.status,
    clientListTotal: list.total,
    detailTitle: detail.title,
    facets: { regions: facets.regions, years: facets.years, categories: facets.categories.map((row: { name: string }) => row.name) },
    preview: { mode: preview.mode, expiresIn: preview.expiresIn, httpStatus: previewResponse.status, bytes: previewBytes.length, pdfMagic: previewBytes.subarray(0, 5).toString() },
    download: { httpStatus: downloadResponse.status, sha256Matches: true, disposition: disposition.includes("attachment") ? "attachment" : disposition, expiresAt: firstExpires, ttlSeconds: ttl, resignedAfterOneSecond: thirdExpires > secondExpires },
    docxPreviewMode: docxPreview.mode
  });

  // ---------------------------------------------------------------- 3. 过期签名

  // 用已过期 TTL（-1 秒）签名同一个对象：OSS 必须拒绝
  const expiredUrl = ossClient.signatureUrl(decodeURIComponent(new URL(preview.url).pathname.slice(1)), { expires: -1 });
  const expiredResponse = await fetch(expiredUrl, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  const expiredStatus = expiredResponse?.status ?? 0;
  assert(!expiredResponse || expiredResponse.status >= 400, `过期签名不应可访问，实际 HTTP ${expiredStatus}`);
  const expiredBody = expiredResponse ? (await expiredResponse.text()).slice(0, 200) : "";
  await step("expired-signature", {
    httpStatus: expiredStatus,
    rejected: expiredResponse === null || expiredStatus >= 400,
    ossError: /AccessDenied|expire|Expired/i.test(expiredBody) ? "AccessDenied/Expired" : expiredBody.slice(0, 80)
  });

  // ---------------------------------------------------------------- 4. 下架 → C 端不可读

  mustSucceed(await api(`/api/v1/platform/library/documents/${pdfDoc.id}/unpublish`, { token: adminToken, body: {} }), "下架 PDF");
  const afterList = mustSucceed(await api("/api/v1/client/library/documents", { token: clientToken }), "下架后 C 端列表");
  assert.equal(afterList.total, 1, "下架后 C 端列表应只剩 1 份");
  assert(!afterList.items.some((item: { id: string }) => item.id === pdfDoc.id), "下架条目不应出现在列表");
  const afterDetail = await api(`/api/v1/client/library/documents/${pdfDoc.id}`, { token: clientToken });
  assert.equal(afterDetail.success, false);
  assert.equal(afterDetail.error.code, 404);
  const afterDownload = await api(`/api/v1/client/library/documents/${pdfDoc.id}/download-url`, { token: clientToken });
  assert.equal(afterDownload.success, false);
  assert.equal(afterDownload.error.code, 404);
  const adminStill = mustSucceed(await api(`/api/v1/platform/library/documents/${pdfDoc.id}`, { token: adminToken }), "下架后 B 端详情");
  assert.equal(adminStill.document.status, "UNPUBLISHED");

  await step("unpublish", {
    clientListTotal: afterList.total,
    detailErrorCode: afterDetail.error.code,
    downloadErrorCode: afterDownload.error.code,
    adminStatus: adminStill.document.status
  });

  // ---------------------------------------------------------------- 5. 跨权限拒绝

  const cTokenOnB = await api("/api/v1/platform/library/documents", { token: clientToken });
  assert.equal(cTokenOnB.success, false);
  assert.equal(cTokenOnB.error.code, 403);
  const noTokenB = await api("/api/v1/platform/library/documents");
  assert.equal(noTokenB.http, 401);
  const noTokenC = await api("/api/v1/client/library/documents");
  assert.equal(noTokenC.http, 401);

  // 非超级管理员的 B_ADMIN：沿用平台边界，即使有权限码也拒绝
  const [weakAdmin] = await db.insert(s.users).values({ displayName: "受限运营", role: "NORMAL_USER", adminLoginEnabled: true, status: "ACTIVE" }).returning();
  await db.insert(s.userAppAccess).values({ userId: weakAdmin!.id, app: "ADMIN", role: "NORMAL_USER", status: "ACTIVE" });
  const [weakRole] = await db.insert(s.roles).values({ code: `lib-role-${id.slice(0, 6)}`, name: "公开文库运营", enabled: true }).returning();
  await db.insert(s.userRoles).values({ userId: weakAdmin!.id, roleId: weakRole!.id });
  for (const code of permissionCodes) {
    const [permission] = await db.select({ id: s.permissions.id }).from(s.permissions).where(eq(s.permissions.code, code)).limit(1);
    if (permission) await db.insert(s.rolePermissions).values({ roleId: weakRole!.id, permissionId: permission.id });
  }
  const weakToken = app.jwt.sign({
    sub: weakAdmin!.id, tokenType: "access", clientType: "B_ADMIN", aud: "admin", role: "NORMAL_USER", jti: randomUUID()
  }, { expiresIn: "2h" });
  const weakList = await api("/api/v1/platform/library/documents", { token: weakToken });
  assert.equal(weakList.success, false);
  assert.equal(weakList.error.code, 403);
  const weakCreate = await api("/api/v1/platform/library/documents", {
    token: weakToken, body: { title: "越权新增", fileId: pdfUpload.fileId }
  });
  assert.equal(weakCreate.error.code, 403);

  // 知识库文件不能当文库资料
  const [knowledgeFile] = await db.insert(s.files).values({
    ownerUserId: adminUser!.id,
    storageProvider: env.STORAGE_PROVIDER,
    bucket: env.STORAGE_BUCKET,
    objectKey: `${prefix}/knowledge-source.pdf`,
    originalName: "知识库来源.pdf",
    mimeType: "application/pdf",
    sizeBytes: pdfBytes.length,
    purpose: "KNOWLEDGE_SOURCE",
    status: "READY"
  }).returning();
  const borrow = await api("/api/v1/platform/library/documents", {
    token: adminToken, body: { title: "借用知识库文件", fileId: knowledgeFile!.id }
  });
  assert.equal(borrow.success, false);
  assert.equal(borrow.error.code, 403);
  assert.match(borrow.error.message, /不是公开文库资料文件/);

  // 非法类型 / 超限
  const badType = await api("/api/v1/platform/library/upload-intents", {
    token: adminToken, body: { kind: "file", fileName: "图集.svg", mimeType: "image/svg+xml", sizeBytes: 100 }
  });
  assert.equal(badType.error.code, 403);
  const tooBig = await api("/api/v1/platform/library/upload-intents", {
    token: adminToken, body: { kind: "file", fileName: "大文件.pdf", mimeType: "application/pdf", sizeBytes: 200 * 1024 * 1024 }
  });
  assert.equal(tooBig.error.code, 403);

  (report.permissions as Array<Record<string, unknown>>).push(
    { case: "C 端令牌访问 B 端文库接口", expected: 403, actual: cTokenOnB.error.code, pass: cTokenOnB.error.code === 403 },
    { case: "未登录访问 B 端文库接口", expected: 401, actual: noTokenB.http, pass: noTokenB.http === 401 },
    { case: "未登录访问 C 端文库接口", expected: 401, actual: noTokenC.http, pass: noTokenC.http === 401 },
    { case: "非超级管理员（有权限码）访问平台文库接口", expected: 403, actual: weakList.error.code, pass: weakList.error.code === 403 },
    { case: "非超级管理员新增文库资料", expected: 403, actual: weakCreate.error.code, pass: weakCreate.error.code === 403 },
    { case: "知识库文件借用为文库资料", expected: 403, actual: borrow.error.code, pass: borrow.error.code === 403 },
    { case: "SVG 伪装为文库资料", expected: 403, actual: badType.error.code, pass: badType.error.code === 403 },
    { case: "200MB 超限文件", expected: 403, actual: tooBig.error.code, pass: tooBig.error.code === 403 }
  );
  await save("report.json", report);

  // ---------------------------------------------------------------- 6. 文库独有文本问小格（真实 SSE）

  // 先放一篇「已发布且 AI_ENABLED」的知识库文档，让检索链路真正被启用。
  // 这样才能区分「检索没跑」和「检索跑了但没命中文库」——后者才是本模块要证明的。
  const KB_MARKER = "KNOWLEDGE-ONLY-可检索标记";
  const [kbDoc] = await db.insert(s.knowledgeDocuments).values({
    title: "知识库对照资料（用于验证检索链路已启用）",
    visibility: "PRIVATE",
    status: "ACTIVE",
    docType: "OTHER",
    createdById: adminUser!.id
  }).returning();
  const [kbVersion] = await db.insert(s.knowledgeDocumentVersions).values({
    documentId: kbDoc!.id,
    version: 1,
    title: kbDoc!.title,
    status: "PUBLISHED",
    usageMode: "AI_ENABLED",
    pipelineStatus: "PUBLISHED",
    publishedAt: new Date(),
    publishedById: adminUser!.id
  }).returning();
  await db.update(s.knowledgeDocuments).set({ currentVersionId: kbVersion!.id }).where(eq(s.knowledgeDocuments.id, kbDoc!.id));
  await db.insert(s.knowledgeChunks).values({
    documentId: kbDoc!.id,
    versionId: kbVersion!.id,
    chunkIndex: 0,
    content: `VICP 外墙保温系统施工要求：基层应平整干燥。${KB_MARKER}`,
    searchText: `VICP 外墙保温系统施工要求：基层应平整干燥。${KB_MARKER}`,
    sourcePage: 1,
    contentType: "PARAGRAPH"
  });

  const [conversation] = await db.insert(s.aiConversations).values({
    userId: clientUser!.id,
    title: "公开文库隔离验收",
    clientApp: "c_app",
    scene: "general_chat"
  }).returning();
  const question = `资料「${MARKER}」里写了什么？请给出原文。`;
  const events: Array<{ event: string, data: any }> = [];
  const sse = await sendTurn(baseUrl, clientToken, conversation!.id, question, event => events.push(event));
  const deltas = sse.filter(event => event.event === "delta").map(event => String(event.data?.text ?? "")).join("");
  const sources = sse.filter(event => event.event === "sources").flatMap(event => Array.isArray(event.data?.items) ? event.data.items : []);
  const done = sse.find(event => event.event === "done");
  assert(done, "真实 SSE 缺少 done 事件");
  assert(!deltas.includes(MARKER), "回答不应复述文库独有标记（否则说明文库被检索到）");
  assert(!JSON.stringify(sources).includes(MARKER), "来源列表不应包含文库资料");
  assert(!JSON.stringify(sse).includes(MARKER), "整条 SSE 流中都不应出现文库独有标记");

  // 对照问句：知识库里有内容时，检索链路必须能返回该来源（证明检索本身是通的）。
  // 直接调用知识检索服务，避免依赖模型是否复述标记（模型可能改写/省略原文）。
  const { searchKnowledge } = await import("../src/modules/knowledge/knowledge.service.js");
  const controlHits = await searchKnowledge(
    app,
    {} as never,
    { id: clientUser!.id, role: "NORMAL_USER", clientType: "C_APP", permissionCodes: [], dataScope: "SELF", departmentIds: [], departmentScopeIds: [], accessibleUserIds: [], audience: "client", app: "CLIENT" } as never,
    { query: KB_MARKER, limit: 10 }
  );
  const controlHitDocs = controlHits.items.map((item: { documentId: string }) => item.documentId);
  assert(controlHitDocs.includes(kbDoc!.id), "对照检索未命中已发布知识库资料，说明检索链路未启用，本轮隔离结论不成立");

  // 关键：检索文库独有标记必须 0 命中（文库不在知识检索范围内）
  const libraryHits = await searchKnowledge(
    app,
    {} as never,
    { id: clientUser!.id, role: "NORMAL_USER", clientType: "C_APP", permissionCodes: [], dataScope: "SELF", departmentIds: [], departmentScopeIds: [], accessibleUserIds: [], audience: "client", app: "CLIENT" } as never,
    { query: MARKER, limit: 10 }
  );
  // 对照：用「文库标记」原文做一次知识检索。即使全文检索松散命中了对照知识库文档，
  // 命中内容也绝不能包含文库标记、也不能是文库条目；知识库 Chunk 里根本不存在该标记。
  const libraryHitText = JSON.stringify(libraryHits.items);
  assert(!libraryHitText.includes(MARKER), `知识检索结果中不应出现文库独有标记：${libraryHitText.slice(0, 200)}`);
  const libraryDocIds = (await db.select({ id: s.publicLibraryDocuments.id }).from(s.publicLibraryDocuments)).map(row => row.id);
  assert(!libraryHits.items.some((item: { documentId: string }) => libraryDocIds.includes(item.documentId)),
    "知识检索不得返回公开文库条目的 ID");
  const markerChunks = (await db.select({ value: count() }).from(s.knowledgeChunks)
    .where(sql`${s.knowledgeChunks.content} like ${`%${MARKER}%`}`))[0]!.value;
  assert.equal(markerChunks, 0, "知识库 Chunk 中不应存在文库独有标记（文库未进入索引）");

  // 知识库只应包含本次对照 fixture 的 1 篇；文库上架没有额外生成任何知识数据
  const afterCounts = {
    documents: (await db.select({ value: count() }).from(s.knowledgeDocuments))[0]!.value,
    versions: (await db.select({ value: count() }).from(s.knowledgeDocumentVersions))[0]!.value,
    chunks: (await db.select({ value: count() }).from(s.knowledgeChunks))[0]!.value,
    pages: (await db.select({ value: count() }).from(s.knowledgePages))[0]!.value,
    assets: (await db.select({ value: count() }).from(s.knowledgeDocumentAssets))[0]!.value,
    parsingJobs: (await db.select({ value: count() }).from(s.parsingJobs))[0]!.value
  };
  assert.deepEqual(afterCounts, { documents: 1, versions: 1, chunks: 1, pages: 0, assets: 0, parsingJobs: 0 },
    "知识库应只有本轮对照 fixture，文库上架不得额外生成知识数据");

  await step("ai-isolation", {
    question,
    answerExcerpt: deltas.slice(0, 400),
    answerMentionsMarker: deltas.includes(MARKER),
    sourceCount: sources.length,
    controlQuery: `知识检索服务直查 ${KB_MARKER}`,
    controlHitDocumentIds: controlHitDocs,
    controlHitsKnowledge: controlHitDocs.includes(kbDoc!.id),
    markerQueryHitCount: libraryHits.items.length,
    markerQueryHitReasons: libraryHits.items.map((item: { hitReason?: string }) => item.hitReason ?? "UNKNOWN"),
    markerQueryHitContainsMarker: libraryHitText.includes(MARKER),
    markerQueryHitLibraryDocumentIds: libraryHits.items
      .map((item: { documentId: string }) => item.documentId)
      .filter((documentId: string) => libraryDocIds.includes(documentId)),
    knowledgeChunksContainingMarker: markerChunks,
    knowledgeCountsAfter: afterCounts,
    sseEventCount: events.length
  });

  // 文库条目仍在库中（证明「没被检索」不是因为资料不存在）
  const stillPublished = mustSucceed(await api("/api/v1/client/library/documents", { token: clientToken }), "验收结束时 C 端列表");
  assert.equal(stillPublished.total, 1);

  // ---------------------------------------------------------------- 7. 旧知识库不退化（源库计数）

  const verifyClient = postgres(sourceUrl, { max: 1, connect_timeout: 8, onnotice: () => {}, connection: { options: "-c default_transaction_read_only=on" } });
  const [afterSource] = await verifyClient`select
      (select count(*)::int from knowledge_documents) as documents,
      (select count(*)::int from knowledge_document_versions) as versions,
      (select count(*)::int from knowledge_chunks) as chunks`;
  await verifyClient.end({ timeout: 5 });
  assert.equal(afterSource.documents, before.documents, "源库 knowledge_documents 计数不应变化");
  assert.equal(afterSource.versions, beforeVersions, "源库 knowledge_document_versions 计数不应变化");
  assert.equal(afterSource.chunks, beforeChunks, "源库 knowledge_chunks 计数不应变化");

  await step("source-kb-unchanged", {
    before: { documents: before.documents, versions: beforeVersions, chunks: beforeChunks },
    after: afterSource
  });

  (report as Record<string, unknown>).result = "PASS";
}

try {
  await main();
} catch (error) {
  (report as Record<string, unknown>).result = "FAIL";
  (report as Record<string, unknown>).error = String((error as Error)?.message ?? error).slice(0, 600);
  throw error;
} finally {
  (report as Record<string, unknown>).finishedAt = new Date().toISOString();
  await cleanup();
  (report as Record<string, unknown>).cleanup = cleanupFailures.length ? { failures: cleanupFailures } : "PASS";
  await save("report.json", report);
}
