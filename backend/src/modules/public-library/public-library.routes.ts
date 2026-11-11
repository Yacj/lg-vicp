import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { env } from "../../config/env.js";
import { files } from "../../db/schema.js";
import { AUDIT_ACTIONS, AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ConflictError, ForbiddenError } from "../../shared/errors.js";
import { requirePermission } from "../../shared/permission-guard.js";
import { PUBLIC_LIBRARY_PERMISSIONS } from "../../shared/public-library-permissions.js";
import { ok } from "../../shared/response.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { renderReportPdfPreview } from "../reports/report-pdf-preview.js";
import {
  assertLibraryCoverType,
  assertLibraryFileType,
  auditLegacyPublicKnowledge,
  buildLibraryObjectKey,
  createLibraryCategory,
  createLibraryDocument,
  createPublicLibrarySignedUrl,
  deleteLibraryCategory,
  deleteLibraryDocument,
  getLibraryDocument,
  getPublicLibraryDocument,
  libraryCoverMaxBytes,
  libraryFileMaxBytes,
  listLibraryCategories,
  listLibraryDocuments,
  listPublicLibrary,
  listPublicLibraryFacets,
  publishLibraryDocument,
  readPublicLibraryPdfFile,
  unpublishLibraryDocument,
  updateLibraryCategory,
  updateLibraryDocument
} from "./public-library.service.js";

const B_TAG = "B端 / 平台 / 公开文库";
const C_TAG = "C端 / 公开文库";

const P = PUBLIC_LIBRARY_PERMISSIONS;

const uuidParams = z.object({ id: z.uuid("ID 格式不正确") });

const libraryStatusSchema = z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED"], "公开文库状态不正确");

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  keyword: z.string().trim().max(120, "关键词不能超过 120 个字符").optional(),
  categoryId: z.uuid("分类 ID 格式不正确").optional(),
  status: libraryStatusSchema.optional(),
  region: z.string().trim().max(80).optional(),
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  sort: z.enum(["latest", "sortOrder", "title"]).default("latest")
});

const publicListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  keyword: z.string().trim().max(120, "关键词不能超过 120 个字符").optional(),
  categoryId: z.uuid("分类 ID 格式不正确").optional(),
  region: z.string().trim().max(80).optional(),
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  sort: z.enum(["latest", "sortOrder", "title"]).default("latest")
});

const categoryBodySchema = z.object({
  code: z.string().trim().min(1, "请输入分类编码").max(80, "分类编码不能超过 80 个字符"),
  name: z.string().trim().min(1, "请输入分类名称").max(120, "分类名称不能超过 120 个字符"),
  description: z.string().trim().max(2000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  enabled: z.boolean().optional()
});

const categoryUpdateSchema = categoryBodySchema.partial();

const documentCreateSchema = z.object({
  title: z.string().trim().min(1, "请输入资料标题").max(255, "标题不能超过 255 个字符"),
  categoryId: z.uuid("分类 ID 格式不正确").nullable().optional(),
  summary: z.string().trim().max(2000, "简介不能超过 2000 个字符").nullable().optional(),
  fileId: z.uuid("资料文件 ID 格式不正确"),
  coverFileId: z.uuid("封面文件 ID 格式不正确").nullable().optional(),
  region: z.string().trim().max(80).nullable().optional(),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  /** 保存并直接上架；默认保存为草稿 */
  publishNow: z.boolean().optional()
});

const documentUpdateSchema = documentCreateSchema.partial().omit({ publishNow: true });

/**
 * 独立公开文库 B 端管理接口。
 *
 * 边界声明（写进 Swagger 摘要，避免被当成知识库入口）：
 * - 只读写 public_library_* 与 files，绝不写 knowledge_*，不投递解析/识别/索引队列；
 * - 因此文库上架不会产生 Knowledge Chunk/Embedding/OCR/Vision，也不会被小格 AI 检索；
 * - 如需进入知识库，必须另走知识库上传与发布审批流程（当前不做自动打通）。
 */
export async function publicLibraryAdminRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const bAdmin = [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN)] as const;

  // ---------------------------------------------------------------- 分类

  route.get("/categories", {
    preHandler: [...bAdmin, requirePermission(P.LIST)],
    schema: { tags: [B_TAG], summary: "公开文库分类列表（含已停用分类）" }
  }, async (request) => {
    const items = await listLibraryCategories(app, { includeDisabled: true });
    return ok(request, { items, total: items.length });
  });

  route.post("/categories", {
    preHandler: [...bAdmin, requirePermission(P.CREATE)],
    schema: { tags: [B_TAG], summary: "新增公开文库分类", body: categoryBodySchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const category = await createLibraryCategory(app, request.body);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_CATEGORY_CREATED,
      targetType: "public_library_category", targetId: category.id,
      afterJson: { code: category.code, name: category.name }
    });
    return ok(request, { category });
  });

  route.patch("/categories/:id", {
    preHandler: [...bAdmin, requirePermission(P.UPDATE)],
    schema: { tags: [B_TAG], summary: "编辑公开文库分类", params: uuidParams, body: categoryUpdateSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const category = await updateLibraryCategory(app, request.params.id, request.body);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_CATEGORY_UPDATED,
      targetType: "public_library_category", targetId: category.id,
      afterJson: { code: category.code, name: category.name, enabled: category.enabled }
    });
    return ok(request, { category });
  });

  route.delete("/categories/:id", {
    preHandler: [...bAdmin, requirePermission(P.DELETE)],
    schema: { tags: [B_TAG], summary: "删除公开文库分类（分类下有资料时拒绝）", params: uuidParams }
  }, async (request) => {
    const user = getCurrentUser(request);
    await deleteLibraryCategory(app, request.params.id);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_CATEGORY_DELETED,
      targetType: "public_library_category", targetId: request.params.id
    });
    return ok(request, { message: "分类已删除" });
  });

  // ---------------------------------------------------------------- 上传凭证（资料 / 封面）

  /**
   * 公开文库专用上传凭证：直接创建 files(purpose=PUBLIC_LIBRARY) + 预签名 PUT。
   * 与 /files/upload-intents 的区别：
   * - 强制 purpose=PUBLIC_LIBRARY（不接受前端指定），不接受 projectId；
   * - 类型/体积在服务端双重校验（路由 + 完成回调魔术字节复核）；
   * - 不复用同 SHA-256 文件：每条文库资料必须持有独立文件，避免上下架互相牵连。
   */
  route.post("/upload-intents", {
    preHandler: [...bAdmin, requirePermission(P.CREATE)],
    schema: {
      tags: [B_TAG],
      summary: "公开文库上传凭证（PDF/DOCX 资料或 PNG/JPG 封面；不进入知识库解析）",
      body: z.object({
        kind: z.enum(["file", "cover"], "上传类型不正确"),
        fileName: z.string().trim().min(1, "请输入文件名").max(255, "文件名不能超过 255 个字符"),
        mimeType: z.string().trim().min(1).max(160),
        sizeBytes: z.number().int().positive("文件大小必须大于 0"),
        sha256: z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 格式不正确").optional()
      })
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const { kind, fileName, mimeType, sizeBytes } = request.body;
    if (kind === "cover") {
      assertLibraryCoverType(fileName, mimeType);
      const max = libraryCoverMaxBytes();
      if (sizeBytes > max) throw new ForbiddenError(`公开文库封面不能超过 ${Math.floor(max / 1024 / 1024)} MB`);
    } else {
      assertLibraryFileType(fileName, mimeType);
      const max = libraryFileMaxBytes();
      if (sizeBytes > max) throw new ForbiddenError(`公开文库资料不能超过 ${Math.floor(max / 1024 / 1024)} MB`);
    }

    const fileId = randomUUID();
    const objectKey = buildLibraryObjectKey(kind, fileId, fileName);
    const file = await app.db.transaction(async (tx) => {
      const [created] = await tx.insert(files).values({
        id: fileId,
        projectId: null,
        ownerUserId: user.id,
        storageProvider: app.storage.provider,
        bucket: app.storage.bucket,
        objectKey,
        originalName: fileName,
        mimeType,
        sizeBytes,
        sha256: request.body.sha256?.toLowerCase() ?? null,
        purpose: "PUBLIC_LIBRARY",
        status: "UPLOADING"
      }).returning();
      await writeAuditLog({
        db: tx, request, actor: user,
        action: AUDIT_ACTIONS.FILE_UPLOAD_CREATED,
        targetType: "file", targetId: created!.id,
        afterJson: { purpose: "PUBLIC_LIBRARY", kind, fileName, sizeBytes, mimeType }
      });
      return created!;
    });
    const upload = await app.storage.createUploadUrl(objectKey, mimeType, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
    return ok(request, {
      mode: "UPLOAD" as const,
      message: "上传凭证创建成功",
      fileId: file.id,
      uploadUrl: upload.url,
      headers: upload.headers,
      expiresAt: upload.expiresAt
    });
  });

  // ---------------------------------------------------------------- 资料

  route.get("/documents", {
    preHandler: [...bAdmin, requirePermission(P.LIST)],
    schema: { tags: [B_TAG], summary: "公开文库资料列表（含草稿与已下架；不含已删除）", querystring: listQuerySchema }
  }, async (request) => {
    const result = await listLibraryDocuments(app, request.query);
    return ok(request, {
      items: result.items,
      total: result.total,
      page: request.query.page,
      pageSize: request.query.pageSize
    });
  });

  route.get("/documents/:id", {
    preHandler: [...bAdmin, requirePermission(P.LIST)],
    schema: { tags: [B_TAG], summary: "公开文库资料详情（管理视角，含下架状态）", params: uuidParams }
  }, async (request) => {
    return ok(request, { document: await getLibraryDocument(app, request.params.id) });
  });

  route.post("/documents", {
    preHandler: [...bAdmin, requirePermission(P.CREATE)],
    schema: { tags: [B_TAG], summary: "新增公开文库资料（绑定已上传的 PDF/DOCX 与可选封面）", body: documentCreateSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const document = await createLibraryDocument(app, user.id, request.body);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_CREATED,
      targetType: "public_library_document", targetId: document.id,
      afterJson: {
        title: document.title, fileId: document.fileId, coverFileId: document.coverFileId,
        categoryId: document.categoryId, status: document.status
      }
    });
    return ok(request, { document });
  });

  route.patch("/documents/:id", {
    preHandler: [...bAdmin, requirePermission(P.UPDATE)],
    schema: { tags: [B_TAG], summary: "编辑公开文库资料", params: uuidParams, body: documentUpdateSchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    const before = await getLibraryDocument(app, request.params.id);
    const document = await updateLibraryDocument(app, user.id, request.params.id, request.body);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_UPDATED,
      targetType: "public_library_document", targetId: document.id,
      beforeJson: { title: before.title, categoryId: before.categoryId, fileId: before.fileId, sortOrder: before.sortOrder },
      afterJson: { title: document.title, categoryId: document.categoryId, fileId: document.fileId, sortOrder: document.sortOrder }
    });
    return ok(request, { document });
  });

  route.post("/documents/:id/publish", {
    preHandler: [...bAdmin, requirePermission(P.PUBLISH)],
    schema: { tags: [B_TAG], summary: "公开文库上架（上架后 C 端立即可读）", params: uuidParams }
  }, async (request) => {
    const user = getCurrentUser(request);
    const document = await publishLibraryDocument(app, user.id, request.params.id);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_PUBLISHED,
      targetType: "public_library_document", targetId: document.id,
      afterJson: { status: document.status, publishedAt: document.publishedAt }
    });
    return ok(request, { document });
  });

  route.post("/documents/:id/unpublish", {
    preHandler: [...bAdmin, requirePermission(P.PUBLISH)],
    schema: { tags: [B_TAG], summary: "公开文库下架（下架后 C 端列表/详情/下载立即不可读）", params: uuidParams }
  }, async (request) => {
    const user = getCurrentUser(request);
    const document = await unpublishLibraryDocument(app, user.id, request.params.id);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_UNPUBLISHED,
      targetType: "public_library_document", targetId: document.id,
      afterJson: { status: document.status, unpublishedAt: document.unpublishedAt }
    });
    return ok(request, { document });
  });

  route.delete("/documents/:id", {
    preHandler: [...bAdmin, requirePermission(P.DELETE)],
    schema: { tags: [B_TAG], summary: "删除公开文库资料（软删除，C 端立即不可读）", params: uuidParams }
  }, async (request) => {
    const user = getCurrentUser(request);
    const before = await getLibraryDocument(app, request.params.id);
    await deleteLibraryDocument(app, user.id, request.params.id);
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_DELETED,
      targetType: "public_library_document", targetId: request.params.id,
      beforeJson: { title: before.title, status: before.status, fileId: before.fileId }
    });
    return ok(request, { message: "公开文库资料已删除" });
  });

  /** B 端预览：管理视角，草稿也可预览（用于上架前核对内容） */
  route.get("/documents/:id/preview-url", {
    preHandler: [...bAdmin, requirePermission(P.LIST)],
    schema: { tags: [B_TAG], summary: "公开文库资料预览地址（短期签名，管理端预览用）", params: uuidParams }
  }, async (request) => {
    const document = await getLibraryDocument(app, request.params.id);
    const [file] = await app.db.select().from(files)
      .where(and(eq(files.id, document.fileId), isNull(files.deletedAt))).limit(1);
    if (!file || file.status !== "READY") throw new ConflictError("资料文件当前不可预览");
    const url = await app.storage.createPreviewUrl(file.objectKey, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
    return ok(request, {
      url,
      expiresIn: env.STORAGE_PRESIGN_EXPIRES_SECONDS,
      mode: file.mimeType === "application/pdf" ? "INLINE" : "DOWNLOAD",
      fileName: file.originalName,
      mimeType: file.mimeType
    });
  });

  // ---------------------------------------------------------------- 兼容审计（只读）

  route.get("/legacy-audit", {
    preHandler: [...bAdmin, requirePermission(P.LIST)],
    schema: { tags: [B_TAG], summary: "旧公开知识文件兼容审计（只读，不迁移、不改知识库发布状态）" }
  }, async (request) => {
    return ok(request, await auditLegacyPublicKnowledge(app));
  });
}

/**
 * C 端公开文库读取接口（C_APP / PC_AI）。
 *
 * 只读 PUBLISHED 条目：下架/草稿/已删除一律 404，不泄露存在性；
 * 文件访问一律现场签发短期 URL，不返回永久地址、不缓存。
 * 与知识库 / AI 检索完全无关：这里读的是 public_library_documents。
 */
export async function publicLibraryClientRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const clientGuard = [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)] as const;

  route.get("/library/documents", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库列表（仅已上架；分类/关键词/地区/年份筛选）", querystring: publicListQuerySchema }
  }, async (request) => {
    getCurrentUser(request);
    const result = await listPublicLibrary(app, request.query);
    return ok(request, {
      items: result.items,
      total: result.total,
      page: request.query.page,
      pageSize: request.query.pageSize
    });
  });

  route.get("/library/facets", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库筛选维度（有已上架资料的分类、地区、年份）" }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await listPublicLibraryFacets(app));
  });

  route.get("/library/documents/:id", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库详情（未上架/已下架返回 404）", params: uuidParams }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, { document: await getPublicLibraryDocument(app, request.params.id) });
  });

  route.get("/library/documents/:id/preview-url", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库在线预览地址（短期签名；Word 返回下载模式）", params: uuidParams }
  }, async (request) => {
    getCurrentUser(request);
    const signed = await createPublicLibrarySignedUrl(app, request.params.id, "preview");
    const mode = signed.mimeType === "application/pdf" ? "INLINE" : "DOWNLOAD";
    return ok(request, { ...signed, mode });
  });

  route.get("/library/documents/:id/download-url", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库下载地址（attachment 短期签名，每次重新签发）", params: uuidParams }
  }, async (request) => {
    const user = getCurrentUser(request);
    const signed = await createPublicLibrarySignedUrl(app, request.params.id, "download");
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_DOWNLOADED,
      targetType: "public_library_document", targetId: request.params.id,
      afterJson: { fileName: signed.fileName, mimeType: signed.mimeType }
    });
    return ok(request, signed);
  });

  route.get("/library/documents/:id/cover-url", {
    preHandler: [...clientGuard],
    schema: { tags: [C_TAG], summary: "公开文库封面地址（短期签名；无封面返回 404）", params: uuidParams }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await createPublicLibrarySignedUrl(app, request.params.id, "cover"));
  });

  route.get("/library/documents/:id/pages/:page", {
    preHandler: [...clientGuard],
    schema: {
      tags: [C_TAG], summary: "公开文库 PDF 逐页预览图（现场渲染，不缓存；仅已上架 PDF）",
      params: uuidParams.extend({ page: z.coerce.number().int().min(1).max(500) })
    }
  }, async (request, reply) => {
    const user = getCurrentUser(request);
    const { row, file } = await readPublicLibraryPdfFile(app, request.params.id);
    const page = await renderReportPdfPreview(() => app.storage.getObject(file.objectKey), request.params.page, {
      pageNotFound: "资料页码不存在",
      busy: "正在加载资料页面，请稍后重试"
    });
    reply.header("Cache-Control", "private, no-store");
    await writeAuditLog({
      db: app.db, request, actor: user,
      action: AUDIT_ACTIONS.PUBLIC_LIBRARY_DOWNLOADED,
      targetType: "public_library_document", targetId: row.id,
      afterJson: { fileName: file.originalName, mimeType: file.mimeType, mode: "PAGE_PREVIEW", pageNumber: page.pageNumber, pdfSha256: page.pdfSha256 }
    });
    return ok(request, page);
  });
}
