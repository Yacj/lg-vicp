/**
 * 模块03 B/C 端界面证据准备：隔离随机库 + 本机 API（随机端口）+ 真实登录账号。
 * 只用于界面截图，不写生产数据。
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as argon2 from "argon2";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { Redis } from "ioredis";
import { Queue } from "bullmq";
import * as s from "../src/db/schema.js";
import { env } from "../src/config/env.js";
import { authPlugin } from "../src/plugins/auth.js";
import { errorHandlerPlugin } from "../src/plugins/error-handler.js";
import { publicLibraryAdminRoutes, publicLibraryClientRoutes } from "../src/modules/public-library/public-library.routes.js";
import { knowledgeRoutes } from "../src/modules/knowledge/knowledge.routes.js";
import { fileRoutes } from "../src/modules/files/files.routes.js";
import { systemManagementRoutes } from "../src/modules/system-management/system-management.routes.js";
import { permissionRoutes } from "../src/modules/permissions/permissions.routes.js";
import { authRoutes } from "../src/modules/auth/auth.routes.js";
import { clientProfileRoutes } from "../src/modules/client-profile/client-profile.routes.js";
import { QUEUE_NAMES, closeQueues, type AppQueues } from "../src/queues/queues.js";
import { createObjectStorage } from "../src/storage/index.js";
import cors from "@fastify/cors";
import { corsPluginOptions } from "../src/shared/cors.js";

const out = path.resolve(process.env.UI_LIBRARY_OUT ?? "docs/ai/evidence/public-library-2026-10-27/ui");
await mkdir(out, { recursive: true });

const id = randomUUID().replaceAll("-", "");
const databaseName = `vicp_lib_ui_${id}`;
const prefix = `vicp-lib-ui-${id}`;
const adminUrl = env.DATABASE_URL;
const admin = postgres(adminUrl, { max: 1, connect_timeout: 8, onnotice: () => {} });
const created: string[] = [];
let client: ReturnType<typeof postgres> | undefined;
let rawRedis: Redis | undefined;
let redis: Redis | undefined;
let queues: AppQueues | undefined;
let app: ReturnType<typeof Fastify> | undefined;

const cleanup = async () => {
  await app?.close().catch(() => undefined);
  if (queues) { await closeQueues(queues).catch(() => undefined); }
  if (rawRedis?.status === "ready") {
    let cursor = "0";
    do {
      const result = await rawRedis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 200);
      cursor = result[0];
      if (result[1].length) await rawRedis.del(...result[1]);
    } while (cursor !== "0");
  }
  rawRedis?.disconnect(); redis?.disconnect();
  if (client) await client.end({ timeout: 5 }).catch(() => undefined);
  await admin.unsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`).catch(() => undefined);
  await admin.end({ timeout: 5 }).catch(() => undefined);
};

try {
  await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  client = postgres(url.toString(), { max: 6, connect_timeout: 8, onnotice: () => {} });
  const db = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });

  // 权限种子（公开文库 5 个）
  const codes = ["system:library:list", "system:library:add", "system:library:edit", "system:library:remove", "system:library:publish"];
  for (const code of codes) {
    await db.insert(s.permissions).values({ code, name: code, resource: "public_library", action: code.split(":").at(-1)! }).onConflictDoNothing();
  }
  await db.insert(s.permissions).values({ code: "platform.manage", name: "平台管理", resource: "platform", action: "manage" }).onConflictDoNothing();

  const password = `Ui-${randomBytes(6).toString("hex")}`;
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const [adminUser] = await db.insert(s.users).values({ displayName: "公开文库验收管理员", role: "SUPER_ADMIN", adminLoginEnabled: true, status: "ACTIVE" }).returning();
  await db.insert(s.userIdentities).values({ userId: adminUser!.id, type: "USERNAME", identifier: "libui", passwordHash, verifiedAt: new Date() });
  await db.insert(s.userAppAccess).values({ userId: adminUser!.id, app: "ADMIN", role: "SUPER_ADMIN", status: "ACTIVE" });

  // C 端读者：真实手机号密码账号，用于 C 端 H5 登录与文库浏览截图
  const clientPhone = "13800000001";
  const [clientUser] = await db.insert(s.users).values({
    displayName: "公开文库验收读者", role: "NORMAL_USER", adminLoginEnabled: false, status: "ACTIVE", phone: clientPhone
  }).returning();
  await db.insert(s.userIdentities).values({ userId: clientUser!.id, type: "PHONE", identifier: clientPhone, passwordHash, verifiedAt: new Date() });
  await db.insert(s.userAppAccess).values({ userId: clientUser!.id, app: "CLIENT", role: "NORMAL_USER", status: "ACTIVE" });

  rawRedis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 3000, retryStrategy: () => null });
  redis = new Redis(env.REDIS_URL, { lazyConnect: true, keyPrefix: `${prefix}:app:`, maxRetriesPerRequest: 1, connectTimeout: 3000, retryStrategy: () => null });
  rawRedis.on("error", () => {}); redis.on("error", () => {});
  await Promise.all([rawRedis.connect(), redis.connect()]);
  const storage = createObjectStorage(env);
  const defaults = { connection: rawRedis, prefix, defaultJobOptions: { removeOnComplete: true, removeOnFail: true } };
  queues = {
    documentProcessing: new Queue(QUEUE_NAMES.DOCUMENT_PROCESSING, defaults), reportGeneration: new Queue(QUEUE_NAMES.REPORT_GENERATION, defaults),
    maintenance: new Queue(QUEUE_NAMES.MAINTENANCE, defaults), aiTitleGeneration: new Queue(QUEUE_NAMES.AI_TITLE_GENERATION, defaults),
    aiConversationMaintenance: new Queue(QUEUE_NAMES.AI_CONVERSATION_MAINTENANCE, defaults), thermalImport: new Queue(QUEUE_NAMES.THERMAL_IMPORT, defaults),
    collectionFetch: new Queue(QUEUE_NAMES.COLLECTION_FETCH, defaults), pageRecognition: new Queue(QUEUE_NAMES.PAGE_RECOGNITION, defaults)
  };
  for (const queue of Object.values(queues)) queue.on("error", () => {});

  app = Fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler); app.setSerializerCompiler(serializerCompiler);
  app.decorate("db", db); app.decorate("sqlClient", client); app.decorate("redis", redis); app.decorate("queues", queues); app.decorate("storage", storage);
  await app.register(errorHandlerPlugin);
  // CORS 必须在 authPlugin 之前注册：authPlugin 的 onRequest 可能提前响应，
  // 后注册的 CORS hook 就不会执行，浏览器会拿不到 Access-Control-Allow-Origin。
  await app.register(cors, corsPluginOptions);
  await app.register(authPlugin);
  await app.register(authRoutes, { prefix: "/api/v1/auth" });
  await app.register(clientProfileRoutes, { prefix: "/api/v1/client" });
  await app.register(systemManagementRoutes, { prefix: "/api/v1/platform" });
  await app.register(permissionRoutes, { prefix: "/api/v1" });
  await app.register(fileRoutes, { prefix: "/api/v1/files" });
  await app.register(publicLibraryAdminRoutes, { prefix: "/api/v1/platform/library" });
  await app.register(publicLibraryClientRoutes, { prefix: "/api/v1/client" });
  // 仅用于「公开知识（兼容）」页的空态渲染：该页读的是知识库公开文档接口
  await app.register(knowledgeRoutes, { prefix: "/api/v1/platform/knowledge" });
  const baseUrl = await app.listen({ host: "127.0.0.1", port: Number(process.env.UI_LIBRARY_API_PORT ?? 11608) });

  // 造 3 条真实数据（PDF/DOCX 文件行 + 已上架/草稿/已下架），供界面展示
  const makeFile = async (name: string, mime: string, objectKey: string, size: number) => {
    const [row] = await db.insert(s.files).values({
      ownerUserId: adminUser!.id, storageProvider: env.STORAGE_PROVIDER, bucket: env.STORAGE_BUCKET,
      objectKey, originalName: name, mimeType: mime, sizeBytes: size, purpose: "PUBLIC_LIBRARY", status: "READY"
    }).returning();
    return row!;
  };
  const [category] = await db.insert(s.publicLibraryCategories).values({ code: "atlas", name: "构造图集", sortOrder: 1 }).returning();
  await db.insert(s.publicLibraryCategories).values([{ code: "standard", name: "标准规范", sortOrder: 2 }, { code: "guide", name: "技术指南", sortOrder: 3 }]);

  const pdf1 = await makeFile("VICP 外墙保温系统构造图集.pdf", "application/pdf", `public-library/file/ui/${id}-1.pdf`, 8_452_112);
  const pdf2 = await makeFile("建筑热工计算参考选用表.pdf", "application/pdf", `public-library/file/ui/${id}-2.pdf`, 12_884_901);
  const docx1 = await makeFile("VICP 薄抹灰系统技术方案.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", `public-library/file/ui/${id}-3.docx`, 2_145_233);
  const cover1 = await makeFile("图集封面.png", "image/png", `public-library/cover/ui/${id}-c1.png`, 342_112);

  await db.insert(s.publicLibraryDocuments).values([
    { title: "VICP 外墙保温系统构造图集（2026 版）", categoryId: category!.id, summary: "包含外墙主断面、门窗洞口、阴阳角等标准构造节点，供设计与施工对照使用。", fileId: pdf1.id, coverFileId: cover1.id, region: "华北", year: 2026, sortOrder: 1, status: "PUBLISHED", publishedAt: new Date("2026-10-20T09:00:00Z"), uploaderId: adminUser!.id, createdById: adminUser!.id, updatedById: adminUser!.id },
    { title: "建筑热工计算参考选用表", categoryId: category!.id, summary: "按构造与厚度给出 K 值与热阻参考，供方案阶段选型参考。", fileId: pdf2.id, region: "全国", year: 2025, sortOrder: 2, status: "PUBLISHED", publishedAt: new Date("2026-10-18T03:30:00Z"), uploaderId: adminUser!.id, createdById: adminUser!.id, updatedById: adminUser!.id },
    { title: "VICP 薄抹灰系统技术方案", categoryId: category!.id, summary: "施工工序、材料要求与验收要点。", fileId: docx1.id, region: "华东", year: 2026, sortOrder: 3, status: "DRAFT", uploaderId: adminUser!.id, createdById: adminUser!.id, updatedById: adminUser!.id },
    { title: "旧版图集（已下架）", categoryId: category!.id, summary: "被 2026 版替代，已下架。", fileId: pdf1.id, region: "华北", year: 2024, sortOrder: 9, status: "UNPUBLISHED", publishedAt: new Date("2025-06-01T00:00:00Z"), unpublishedAt: new Date("2026-10-01T00:00:00Z"), uploaderId: adminUser!.id, createdById: adminUser!.id, updatedById: adminUser!.id }
  ]);

  await writeFile(path.join(out, "environment.json"), `${JSON.stringify({
    database: databaseName, redisPrefix: prefix, apiBaseUrl: baseUrl,
    login: { identifier: "libui", password },
    clientLogin: { phone: clientPhone, password },
    passwordFile: "credentials.json (本目录，验收后删除)"
  }, null, 2)}\n`);
  await writeFile(path.join(out, "credentials.json"), `${JSON.stringify({ identifier: "libui", password, clientPhone }, null, 2)}\n`);
  console.log(JSON.stringify({ ready: true, baseUrl, database: databaseName, password }));
  // 保持进程存活，供浏览器截图
  await new Promise(() => {});
} catch (error) {
  console.error(error);
  await cleanup();
  process.exit(1);
}
