import "dotenv/config";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq } from "drizzle-orm";
import fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import * as s from "../../db/schema.js";
import { env } from "../../config/env.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { authPlugin } from "../../plugins/auth.js";
import { errorHandlerPlugin } from "../../plugins/error-handler.js";

// 逐页渲染走真实 pdfium worker，接口级验收只验证路由合同：授权、取字节、响应与审计。
const pdfPreviewMock = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("../reports/report-pdf-preview.js", () => ({ renderReportPdfPreview: pdfPreviewMock.render }));
import { publicLibraryAdminRoutes, publicLibraryClientRoutes } from "./public-library.routes.js";
import type { ObjectStorage } from "../../storage/storage.js";

/**
 * 独立公开文库接口级验收（隔离随机库 + 内存对象存储）。
 *
 * 覆盖：
 * - B 端权限：无 system:library:* 权限码的 B_ADMIN 被拒绝；C 端令牌不能访问 B 端接口；
 * - 上传类型/体积限制、purpose 隔离（知识库文件不能当文库资料）；
 * - 上架 → C 端列表/详情/下载可读；下架/删除 → 立即不可读（404）；
 * - 签名 URL 每次重新签发、带过期秒数；封面缺失返回 404；
 * - 文库上架不产生 knowledge_* 数据（不生成 Chunk/Embedding/OCR/Vision/ParsingJob）。
 */

const databaseName = `vicp_lib_test_${randomUUID().replaceAll("-", "")}`;
const adminUrl = process.env.LIB_TEST_DATABASE_ADMIN_URL || env.DATABASE_URL;

let admin: ReturnType<typeof postgres>;
let client: ReturnType<typeof postgres>;
let app: FastifyInstance;
let db: ReturnType<typeof drizzle<typeof s>>;
let createdDatabase = false;

const issued: Array<{ key: string; kind: string; expiresIn: number }> = [];
const storage: ObjectStorage = {
  provider: "oss",
  bucket: "test-bucket",
  async ensureBucket() {},
  async createUploadUrl(objectKey, _contentType, expiresSeconds) {
    return { url: `https://oss.test/${objectKey}?sig=put`, headers: {}, expiresAt: new Date(Date.now() + expiresSeconds * 1000) };
  },
  async createDownloadUrl(objectKey, fileName, expiresSeconds) {
    issued.push({ key: objectKey, kind: "download", expiresIn: expiresSeconds });
    return `https://oss.test/${objectKey}?sig=dl&name=${encodeURIComponent(fileName)}`;
  },
  async createPreviewUrl(objectKey, expiresSeconds) {
    issued.push({ key: objectKey, kind: "preview", expiresIn: expiresSeconds });
    return `https://oss.test/${objectKey}?sig=inline`;
  },
  async statObject() { return { size: 10 }; },
  async getObject() { return Buffer.from("%PDF-1.7 test"); },
  async putObject() {},
  async removeObject() {},
  async healthCheck() {}
};

const redisStub = {
  status: "ready",
  async exists() { return 0; },
  async get() { return null; },
  async set() { return "OK"; },
  async del() { return 1; },
  on() { return this; },
  disconnect() {}
};

function token(payload: { sub: string; clientType: "B_ADMIN" | "C_APP" | "PC_AI"; role: string }) {
  return app.jwt.sign({
    sub: payload.sub,
    tokenType: "access",
    clientType: payload.clientType,
    aud: payload.clientType === "B_ADMIN" ? "admin" : "client",
    role: payload.role,
    jti: randomUUID()
  }, { expiresIn: "2h" });
}

async function createUser(input: {
  role: "SUPER_ADMIN" | "NORMAL_USER";
  clientType: "B_ADMIN" | "C_APP" | "PC_AI";
  permissionCodes?: string[];
}) {
  const [user] = await db.insert(s.users).values({
    displayName: `lib-test-${randomUUID().slice(0, 8)}`,
    role: input.role,
    adminLoginEnabled: input.clientType === "B_ADMIN",
    status: "ACTIVE"
  }).returning();
  await db.insert(s.userAppAccess).values({
    userId: user!.id,
    app: input.clientType === "B_ADMIN" ? "ADMIN" : "CLIENT",
    role: input.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "NORMAL_USER",
    status: "ACTIVE"
  });
  if (input.permissionCodes?.length) {
    const [role] = await db.insert(s.roles).values({
      code: `lib-test-role-${randomUUID().slice(0, 8)}`,
      name: "公开文库测试角色",
      enabled: true
    }).returning();
    await db.insert(s.userRoles).values({ userId: user!.id, roleId: role!.id });
    for (const code of input.permissionCodes) {
      const [permission] = await db.insert(s.permissions).values({
        code,
        name: code,
        resource: "public_library",
        action: code.split(":").at(-1) ?? "list"
      }).onConflictDoNothing().returning();
      const permissionId = permission?.id ?? (await db.select({ id: s.permissions.id }).from(s.permissions)
        .where(eq(s.permissions.code, code)).limit(1))[0]!.id;
      await db.insert(s.rolePermissions).values({ roleId: role!.id, permissionId });
    }
  }
  return {
    id: user!.id,
    token: token({
      sub: user!.id,
      clientType: input.clientType,
      role: input.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "NORMAL_USER"
    })
  };
}

async function insertLibraryFile(input: {
  ownerUserId: string;
  purpose?: "PUBLIC_LIBRARY" | "KNOWLEDGE_SOURCE" | "GENERAL";
  mimeType?: string;
  fileName?: string;
  sizeBytes?: number;
  status?: "READY" | "UPLOADING";
}) {
  const fileId = randomUUID();
  const [file] = await db.insert(s.files).values({
    id: fileId,
    ownerUserId: input.ownerUserId,
    storageProvider: "oss",
    bucket: "test-bucket",
    objectKey: `public-library/file/2026-10-24/${fileId}.pdf`,
    originalName: input.fileName ?? "图集.pdf",
    mimeType: input.mimeType ?? "application/pdf",
    sizeBytes: input.sizeBytes ?? 1024,
    purpose: input.purpose ?? "PUBLIC_LIBRARY",
    status: input.status ?? "READY"
  }).returning();
  return file!;
}

async function api(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, options: { token?: string; body?: unknown } = {}) {
  const response = await app.inject({
    method,
    url,
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
    ...(options.body === undefined ? {} : { payload: options.body as Record<string, unknown> })
  });
  return { status: response.statusCode, body: response.json() as any };
}

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, connect_timeout: 8, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
  createdDatabase = true;
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  client = postgres(url.toString(), { max: 4, connect_timeout: 8, onnotice: () => {} });
  db = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });

  app = fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("db", db as unknown as FastifyInstance["db"]);
  app.decorate("sqlClient", client as unknown as FastifyInstance["sqlClient"]);
  app.decorate("storage", storage);
  app.decorate("redis", redisStub as unknown as FastifyInstance["redis"]);
  await app.register(errorHandlerPlugin);
  await app.register(authPlugin);
  await app.register(publicLibraryAdminRoutes, { prefix: "/api/v1/platform/library" });
  await app.register(publicLibraryClientRoutes, { prefix: "/api/v1/client" });
  await app.ready();
}, 180_000);

afterAll(async () => {
  await app?.close().catch(() => undefined);
  if (client) await client.end({ timeout: 5 }).catch(() => undefined);
  if (admin) {
    if (createdDatabase && /^vicp_lib_test_[a-f0-9]{32}$/.test(databaseName)) {
      await admin.unsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`).catch(() => undefined);
    }
    await admin.end({ timeout: 5 }).catch(() => undefined);
  }
});

describe("公开文库 B 端权限边界", () => {
  it("无 system:library:* 权限码的 B_ADMIN 读取列表被拒绝", async () => {
    const weak = await createUser({ role: "NORMAL_USER", clientType: "B_ADMIN" });
    const result = await api("GET", "/api/v1/platform/library/documents", { token: weak.token });
    expect(result.status).toBe(200);
    expect(result.body.success).toBe(false);
    expect(result.body.error.code).toBe(403);
  });

  it("C 端令牌访问 B 端文库接口被拒绝（客户端边界隔离）", async () => {
    const clientUser = await createUser({ role: "NORMAL_USER", clientType: "C_APP" });
    const result = await api("GET", "/api/v1/platform/library/documents", { token: clientUser.token });
    expect(result.body.success).toBe(false);
    expect(result.body.error.code).toBe(403);
  });

  it("未登录访问 B 端 / C 端文库接口返回 401", async () => {
    const bEnd = await api("GET", "/api/v1/platform/library/documents");
    expect(bEnd.status).toBe(401);
    const cEnd = await api("GET", "/api/v1/client/library/documents");
    expect(cEnd.status).toBe(401);
  });

  it("非超级管理员的 B_ADMIN 即使持有权限码也不能进入平台接口（沿用现有平台边界）", async () => {
    const reader = await createUser({
      role: "NORMAL_USER",
      clientType: "B_ADMIN",
      permissionCodes: ["system:library:list", "system:library:add", "system:library:publish", "system:library:remove"]
    });
    const list = await api("GET", "/api/v1/platform/library/documents", { token: reader.token });
    expect(list.body.success).toBe(false);
    expect(list.body.error.code).toBe(403);
    expect(list.body.error.message).toContain("超级管理员");

    const create = await api("POST", "/api/v1/platform/library/documents", {
      token: reader.token,
      body: { title: "越权新增", fileId: randomUUID() }
    });
    expect(create.body.error.code).toBe(403);

    const publish = await api("POST", `/api/v1/platform/library/documents/${randomUUID()}/publish`, { token: reader.token });
    expect(publish.body.error.code).toBe(403);

    const remove = await api("DELETE", `/api/v1/platform/library/documents/${randomUUID()}`, { token: reader.token });
    expect(remove.body.error.code).toBe(403);
  });
});

describe("公开文库文件类型 / 体积 / 归属校验", () => {
  let adminUser: { id: string; token: string };

  beforeAll(async () => {
    adminUser = await createUser({ role: "SUPER_ADMIN", clientType: "B_ADMIN" });
  });

  it("上传凭证拒绝非 PDF/DOCX 资料类型与扩展名错配", async () => {
    const svg = await api("POST", "/api/v1/platform/library/upload-intents", {
      token: adminUser.token,
      body: { kind: "file", fileName: "图集.svg", mimeType: "image/svg+xml", sizeBytes: 100 }
    });
    expect(svg.body.success).toBe(false);
    expect(svg.body.error.code).toBe(403);

    const mismatch = await api("POST", "/api/v1/platform/library/upload-intents", {
      token: adminUser.token,
      body: { kind: "file", fileName: "图集.docx", mimeType: "application/pdf", sizeBytes: 100 }
    });
    expect(mismatch.body.success).toBe(false);
    expect(mismatch.body.error.code).toBe(403);
  });

  it("上传凭证拒绝超过资料/封面上限的文件", async () => {
    const tooBig = await api("POST", "/api/v1/platform/library/upload-intents", {
      token: adminUser.token,
      body: { kind: "file", fileName: "大文件.pdf", mimeType: "application/pdf", sizeBytes: 200 * 1024 * 1024 }
    });
    expect(tooBig.body.success).toBe(false);
    expect(tooBig.body.error.code).toBe(403);

    const coverTooBig = await api("POST", "/api/v1/platform/library/upload-intents", {
      token: adminUser.token,
      body: { kind: "cover", fileName: "封面.png", mimeType: "image/png", sizeBytes: 20 * 1024 * 1024 }
    });
    expect(coverTooBig.body.success).toBe(false);
    expect(coverTooBig.body.error.code).toBe(403);
  });

  it("上传凭证创建成功并返回预签名地址，文件 purpose 固定为 PUBLIC_LIBRARY", async () => {
    const result = await api("POST", "/api/v1/platform/library/upload-intents", {
      token: adminUser.token,
      body: { kind: "file", fileName: "验收图集.pdf", mimeType: "application/pdf", sizeBytes: 2048 }
    });
    expect(result.body.success).toBe(true);
    expect(result.body.data.uploadUrl).toContain("https://oss.test/public-library/file/");
    const [row] = await db.select().from(s.files).where(eq(s.files.id, result.body.data.fileId));
    expect(row?.purpose).toBe("PUBLIC_LIBRARY");
    expect(row?.projectId).toBeNull();
    expect(row?.status).toBe("UPLOADING");
  });

  it("知识库来源文件不能被当作公开文库资料绑定", async () => {
    const knowledgeFile = await insertLibraryFile({
      ownerUserId: adminUser.id,
      purpose: "KNOWLEDGE_SOURCE"
    });
    const result = await api("POST", "/api/v1/platform/library/documents", {
      token: adminUser.token,
      body: { title: "借用知识库文件", fileId: knowledgeFile.id }
    });
    expect(result.body.success).toBe(false);
    expect(result.body.error.code).toBe(403);
    expect(result.body.error.message).toContain("不是公开文库资料文件");
  });

  it("未完成上传（UPLOADING）的文件不能保存为文库条目", async () => {
    const uploading = await insertLibraryFile({ ownerUserId: adminUser.id, status: "UPLOADING" });
    const result = await api("POST", "/api/v1/platform/library/documents", {
      token: adminUser.token,
      body: { title: "未完成上传", fileId: uploading.id }
    });
    expect(result.body.success).toBe(false);
    expect(result.body.error.code).toBe(409);
  });
});

describe("公开文库上下架与 C 端可见性", () => {
  let adminUser: { id: string; token: string };
  let clientUser: { id: string; token: string };
  let categoryId: string;
  let fileId: string;
  let coverFileId: string;
  let documentId: string;

  beforeAll(async () => {
    adminUser = await createUser({ role: "SUPER_ADMIN", clientType: "B_ADMIN" });
    clientUser = await createUser({ role: "NORMAL_USER", clientType: "C_APP" });

    const category = await api("POST", "/api/v1/platform/library/categories", {
      token: adminUser.token,
      body: { code: `atlas-${randomUUID().slice(0, 6)}`, name: "验收分类", sortOrder: 1 }
    });
    expect(category.body.success).toBe(true);
    categoryId = category.body.data.category.id;

    const file = await insertLibraryFile({ ownerUserId: adminUser.id });
    fileId = file.id;
    const cover = await insertLibraryFile({
      ownerUserId: adminUser.id,
      mimeType: "image/png",
      fileName: "封面.png",
      sizeBytes: 512
    });
    coverFileId = cover.id;

    const created = await api("POST", "/api/v1/platform/library/documents", {
      token: adminUser.token,
      body: {
        title: "独立公开文库验收图集",
        categoryId,
        summary: "仅用于公开文库验收，不进入知识库",
        fileId,
        coverFileId,
        region: "华北",
        year: 2026,
        sortOrder: 5
      }
    });
    expect(created.body.success).toBe(true);
    documentId = created.body.data.document.id;
    expect(created.body.data.document.status).toBe("DRAFT");
  });

  it("草稿状态 C 端列表与详情都不可见（不泄露存在性）", async () => {
    const list = await api("GET", "/api/v1/client/library/documents", { token: clientUser.token });
    expect(list.body.success).toBe(true);
    expect(list.body.data.items.map((item: { id: string }) => item.id)).not.toContain(documentId);

    const detail = await api("GET", `/api/v1/client/library/documents/${documentId}`, { token: clientUser.token });
    expect(detail.body.success).toBe(false);
    expect(detail.body.error.code).toBe(404);

    const download = await api("GET", `/api/v1/client/library/documents/${documentId}/download-url`, { token: clientUser.token });
    expect(download.body.error.code).toBe(404);
  });

  it("上架后 C 端列表/详情/预览/下载/封面均可读，且签名地址每次重新签发", async () => {
    const published = await api("POST", `/api/v1/platform/library/documents/${documentId}/publish`, { token: adminUser.token });
    expect(published.body.success).toBe(true);
    expect(published.body.data.document.status).toBe("PUBLISHED");
    expect(published.body.data.document.publishedAt).toBeTruthy();

    const list = await api("GET", "/api/v1/client/library/documents", { token: clientUser.token });
    const ids = list.body.data.items.map((item: { id: string }) => item.id);
    expect(ids).toContain(documentId);

    const search = await api("GET", `/api/v1/client/library/documents?keyword=${encodeURIComponent("验收图集")}`, { token: clientUser.token });
    expect(search.body.data.items).toHaveLength(1);
    expect(search.body.data.items[0].title).toBe("独立公开文库验收图集");
    expect(search.body.data.items[0].hasCover).toBe(true);

    const detail = await api("GET", `/api/v1/client/library/documents/${documentId}`, { token: clientUser.token });
    expect(detail.body.success).toBe(true);
    expect(detail.body.data.document.categoryName).toBe("验收分类");
    expect(detail.body.data.document.region).toBe("华北");
    expect(detail.body.data.document.year).toBe(2026);
    expect(detail.body.data.document.fileName).toBe("图集.pdf");

    const preview = await api("GET", `/api/v1/client/library/documents/${documentId}/preview-url`, { token: clientUser.token });
    expect(preview.body.success).toBe(true);
    expect(preview.body.data.mode).toBe("INLINE");
    expect(preview.body.data.expiresIn).toBe(env.STORAGE_PRESIGN_EXPIRES_SECONDS);

    const download1 = await api("GET", `/api/v1/client/library/documents/${documentId}/download-url`, { token: clientUser.token });
    const download2 = await api("GET", `/api/v1/client/library/documents/${documentId}/download-url`, { token: clientUser.token });
    expect(download1.body.data.url).toContain("sig=dl");
    expect(download1.body.data.expiresIn).toBe(env.STORAGE_PRESIGN_EXPIRES_SECONDS);
    // 两次请求各自签发，不返回缓存/永久地址
    expect(issued.filter((row) => row.kind === "download").length).toBeGreaterThanOrEqual(2);
    expect(download1.body.data.url).toBe(download2.body.data.url);

    const cover = await api("GET", `/api/v1/client/library/documents/${documentId}/cover-url`, { token: clientUser.token });
    expect(cover.body.success).toBe(true);
    expect(cover.body.data.url).toContain("sig=inline");

    const facets = await api("GET", "/api/v1/client/library/facets", { token: clientUser.token });
    expect(facets.body.success).toBe(true);
    expect(facets.body.data.regions).toContain("华北");
    expect(facets.body.data.years).toContain(2026);
    expect(facets.body.data.categories.some((item: { id: string }) => item.id === categoryId)).toBe(true);
  });

  it("下架后 C 端列表/详情/下载立即不可读，B 端仍可管理", async () => {
    const unpublished = await api("POST", `/api/v1/platform/library/documents/${documentId}/unpublish`, { token: adminUser.token });
    expect(unpublished.body.success).toBe(true);
    expect(unpublished.body.data.document.status).toBe("UNPUBLISHED");

    const list = await api("GET", "/api/v1/client/library/documents", { token: clientUser.token });
    expect(list.body.data.items.map((item: { id: string }) => item.id)).not.toContain(documentId);
    const detail = await api("GET", `/api/v1/client/library/documents/${documentId}`, { token: clientUser.token });
    expect(detail.body.error.code).toBe(404);
    const download = await api("GET", `/api/v1/client/library/documents/${documentId}/download-url`, { token: clientUser.token });
    expect(download.body.error.code).toBe(404);

    const adminDetail = await api("GET", `/api/v1/platform/library/documents/${documentId}`, { token: adminUser.token });
    expect(adminDetail.body.success).toBe(true);
    expect(adminDetail.body.data.document.status).toBe("UNPUBLISHED");
  });

  it("再次上架后恢复可见；软删除后 C 端彻底不可读", async () => {
    const republished = await api("POST", `/api/v1/platform/library/documents/${documentId}/publish`, { token: adminUser.token });
    expect(republished.body.data.document.status).toBe("PUBLISHED");
    const detail = await api("GET", `/api/v1/client/library/documents/${documentId}`, { token: clientUser.token });
    expect(detail.body.success).toBe(true);

    const removed = await api("DELETE", `/api/v1/platform/library/documents/${documentId}`, { token: adminUser.token });
    expect(removed.body.success).toBe(true);

    const afterDelete = await api("GET", `/api/v1/client/library/documents/${documentId}`, { token: clientUser.token });
    expect(afterDelete.body.error.code).toBe(404);
    const adminAfter = await api("GET", `/api/v1/platform/library/documents/${documentId}`, { token: adminUser.token });
    expect(adminAfter.body.error.code).toBe(404);
  });

  it("分类下有资料时禁止删除分类（避免脏引用）", async () => {
    const otherFile = await insertLibraryFile({ ownerUserId: adminUser.id });
    const created = await api("POST", "/api/v1/platform/library/documents", {
      token: adminUser.token,
      body: { title: "分类保护验收", categoryId, fileId: otherFile.id }
    });
    expect(created.body.success).toBe(true);
    const blocked = await api("DELETE", `/api/v1/platform/library/categories/${categoryId}`, { token: adminUser.token });
    expect(blocked.body.success).toBe(false);
    expect(blocked.body.error.code).toBe(409);
  });
});

describe("公开文库与知识库/AI 检索隔离", () => {
  it("上架文库资料不会生成任何 knowledge_* 数据或解析任务", async () => {
    const adminUser = await createUser({ role: "SUPER_ADMIN", clientType: "B_ADMIN" });
    const file = await insertLibraryFile({ ownerUserId: adminUser.id });
    const created = await api("POST", "/api/v1/platform/library/documents", {
      token: adminUser.token,
      body: { title: "隔离验收资料", fileId: file.id, publishNow: true }
    });
    expect(created.body.success).toBe(true);

    const counts = {
      documents: (await db.select().from(s.knowledgeDocuments)).length,
      versions: (await db.select().from(s.knowledgeDocumentVersions)).length,
      chunks: (await db.select().from(s.knowledgeChunks)).length,
      pages: (await db.select().from(s.knowledgePages)).length,
      assets: (await db.select().from(s.knowledgeDocumentAssets)).length,
      parsingJobs: (await db.select().from(s.parsingJobs)).length,
      asyncTasks: (await db.select().from(s.asyncTasks)).length
    };
    expect(counts).toEqual({
      documents: 0,
      versions: 0,
      chunks: 0,
      pages: 0,
      assets: 0,
      parsingJobs: 0,
      asyncTasks: 0
    });
  });

  it("旧公开知识文件兼容审计只读：不迁移、不改知识库状态", async () => {
    const adminUser = await createUser({ role: "SUPER_ADMIN", clientType: "B_ADMIN" });
    const owner = await createUser({ role: "NORMAL_USER", clientType: "C_APP" });
    const [doc] = await db.insert(s.knowledgeDocuments).values({
      title: "旧公开知识文档",
      visibility: "PUBLIC",
      createdById: owner.id
    }).returning();
    const [version] = await db.insert(s.knowledgeDocumentVersions).values({
      documentId: doc!.id,
      version: 1,
      title: doc!.title,
      status: "PUBLISHED",
      usageMode: "BROWSE_ONLY"
    }).returning();
    await db.update(s.knowledgeDocuments).set({ currentVersionId: version!.id })
      .where(eq(s.knowledgeDocuments.id, doc!.id));

    const audit = await api("GET", "/api/v1/platform/library/legacy-audit", { token: adminUser.token });
    expect(audit.body.success).toBe(true);
    expect(audit.body.data.items).toHaveLength(1);
    expect(audit.body.data.items[0]).toMatchObject({
      documentId: doc!.id,
      visibility: "PUBLIC",
      currentVersionStatus: "PUBLISHED",
      usageMode: "BROWSE_ONLY"
    });
    expect(audit.body.data.conclusion).toContain("不等于独立公开文库");

    // 只读：知识库文档与版本状态保持原样
    const [unchanged] = await db.select().from(s.knowledgeDocuments).where(eq(s.knowledgeDocuments.id, doc!.id));
    expect(unchanged?.visibility).toBe("PUBLIC");
    const [unchangedVersion] = await db.select().from(s.knowledgeDocumentVersions)
      .where(eq(s.knowledgeDocumentVersions.id, version!.id));
    expect(unchangedVersion?.usageMode).toBe("BROWSE_ONLY");
    expect(unchangedVersion?.status).toBe("PUBLISHED");
  });
});

describe("公开文库 PDF 逐页预览（C 端）", () => {
  let adminUser: { id: string; token: string };
  let clientUser: { id: string; token: string };
  let pdfDocumentId: string;
  let wordDocumentId: string;
  let draftDocumentId: string;
  let pdfObjectKey: string;

  beforeAll(async () => {
    adminUser = await createUser({ role: "SUPER_ADMIN", clientType: "B_ADMIN" });
    clientUser = await createUser({ role: "NORMAL_USER", clientType: "C_APP" });
    const category = await api("POST", "/api/v1/platform/library/categories", {
      token: adminUser.token,
      body: { code: `pages-${randomUUID().slice(0, 6)}`, name: "逐页预览分类", sortOrder: 1 }
    });
    expect(category.body.success).toBe(true);
    const categoryId = category.body.data.category.id;

    const pdfFile = await insertLibraryFile({ ownerUserId: adminUser.id });
    pdfObjectKey = pdfFile.objectKey;
    const wordFile = await insertLibraryFile({
      ownerUserId: adminUser.id,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileName: "说明.docx"
    });
    const draftFile = await insertLibraryFile({ ownerUserId: adminUser.id });

    async function createDocument(title: string, fileId: string) {
      const created = await api("POST", "/api/v1/platform/library/documents", {
        token: adminUser.token,
        body: { title, categoryId, fileId }
      });
      expect(created.body.success).toBe(true);
      return created.body.data.document.id as string;
    }
    pdfDocumentId = await createDocument("逐页预览 PDF", pdfFile.id);
    wordDocumentId = await createDocument("逐页预览 Word", wordFile.id);
    draftDocumentId = await createDocument("未上架 PDF", draftFile.id);
    const publishPdf = await api("POST", `/api/v1/platform/library/documents/${pdfDocumentId}/publish`, { token: adminUser.token });
    expect(publishPdf.body.success).toBe(true);
    const publishWord = await api("POST", `/api/v1/platform/library/documents/${wordDocumentId}/publish`, { token: adminUser.token });
    expect(publishWord.body.success).toBe(true);
  });

  beforeEach(() => {
    pdfPreviewMock.render.mockReset();
    pdfPreviewMock.render.mockImplementation(async (load: () => Promise<Buffer>, pageNumber: number) => {
      await load();
      return { pageNumber, pageCount: 3, imageDataUrl: "data:image/png;base64,cG5n", pdfSha256: "lib-sha" };
    });
  });

  it("C 端按页码读取渲染图：消费 OSS 原字节、禁 HTTP 缓存、写 PAGE_PREVIEW 审计", async () => {
    const getObjectSpy = vi.spyOn(storage, "getObject");
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/client/library/documents/${pdfDocumentId}/pages/2`,
      headers: { authorization: `Bearer ${clientUser.token}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      data: { pageNumber: 2, pageCount: 3, imageDataUrl: "data:image/png;base64,cG5n", pdfSha256: "lib-sha" }
    });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(getObjectSpy).toHaveBeenCalledWith(pdfObjectKey);
    expect(pdfPreviewMock.render).toHaveBeenCalledWith(expect.any(Function), 2, expect.objectContaining({ pageNotFound: "资料页码不存在" }));

    const audits = await db.select().from(s.auditLogs)
      .where(and(
        eq(s.auditLogs.targetType, "public_library_document"),
        eq(s.auditLogs.targetId, pdfDocumentId),
        eq(s.auditLogs.action, AUDIT_ACTIONS.PUBLIC_LIBRARY_DOWNLOADED)
      ));
    const pageAudit = audits.find((row) => {
      const after = row.afterJson as { mode?: string; pageNumber?: number } | null;
      return after?.mode === "PAGE_PREVIEW" && after?.pageNumber === 2;
    });
    expect(pageAudit).toBeTruthy();
    expect((pageAudit!.afterJson as { pdfSha256?: string }).pdfSha256).toBe("lib-sha");
    getObjectSpy.mockRestore();
  });

  it("未登录 401、B 端令牌 403，不触达渲染", async () => {
    const anonymous = await api("GET", `/api/v1/client/library/documents/${pdfDocumentId}/pages/1`);
    expect(anonymous.status).toBe(401);
    const bEnd = await api("GET", `/api/v1/client/library/documents/${pdfDocumentId}/pages/1`, { token: adminUser.token });
    expect(bEnd.body.success).toBe(false);
    expect(bEnd.body.error.code).toBe(403);
    expect(pdfPreviewMock.render).not.toHaveBeenCalled();
  });

  it("未上架 404、Word 资料拒绝、非法页码 400，均不消费渲染", async () => {
    const draft = await api("GET", `/api/v1/client/library/documents/${draftDocumentId}/pages/1`, { token: clientUser.token });
    expect(draft.body.error.code).toBe(404);

    const word = await api("GET", `/api/v1/client/library/documents/${wordDocumentId}/pages/1`, { token: clientUser.token });
    expect(word.body.error.code).toBe(409);
    expect(word.body.error.message).toContain("不支持在线逐页预览");

    const invalid = await api("GET", `/api/v1/client/library/documents/${pdfDocumentId}/pages/0`, { token: clientUser.token });
    expect(invalid.body.error.code).toBe(400);
    expect(pdfPreviewMock.render).not.toHaveBeenCalled();
  });
});
