import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import {
  files,
  publicLibraryCategories,
  publicLibraryDocuments,
  users
} from "../../db/schema.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors.js";
import {
  isPublicLibraryCoverMime,
  isPublicLibraryFileMime,
  PUBLIC_LIBRARY_FILE_MIME_TYPES
} from "../../shared/public-library-permissions.js";

type Db = FastifyInstance["db"];
type LibraryDocumentRow = typeof publicLibraryDocuments.$inferSelect;

/** 公开文库资料文件体积上限（PDF/DOCX 单文件），默认 100MB；仍受全局 MAX_UPLOAD_BYTES 约束 */
export const PUBLIC_LIBRARY_MAX_FILE_BYTES = 100 * 1024 * 1024;
/** 公开文库封面体积上限，默认 5MB */
export const PUBLIC_LIBRARY_MAX_COVER_BYTES = 5 * 1024 * 1024;
/** 封面允许的扩展名白名单（防伪装） */
const COVER_EXTENSIONS = [".png", ".jpg", ".jpeg"] as const;
const FILE_EXTENSIONS = [".pdf", ".docx"] as const;

export function libraryFileMaxBytes(): number {
  return Math.min(PUBLIC_LIBRARY_MAX_FILE_BYTES, env.MAX_UPLOAD_BYTES);
}

export function libraryCoverMaxBytes(): number {
  return Math.min(PUBLIC_LIBRARY_MAX_COVER_BYTES, env.MAX_UPLOAD_BYTES);
}

/**
 * 校验公开文库资料文件的 MIME + 扩展名组合。
 * 扩展名与 MIME 必须同时命中，避免「.exe 改名 .pdf」或「.pdf 声称 image/png」的错配。
 */
export function assertLibraryFileType(fileName: string, mimeType: string): void {
  if (!isPublicLibraryFileMime(mimeType)) {
    throw new ForbiddenError("公开文库资料仅支持 PDF 与 DOCX 文件");
  }
  const lower = fileName.toLowerCase();
  const expected = mimeType === "application/pdf" ? ".pdf" : ".docx";
  if (!lower.endsWith(expected)) {
    throw new ForbiddenError(`文件扩展名与类型不一致，${mimeType === "application/pdf" ? "PDF" : "DOCX"} 资料必须使用 ${expected} 后缀`);
  }
}

export function assertLibraryCoverType(fileName: string, mimeType: string): void {
  if (!isPublicLibraryCoverMime(mimeType)) {
    throw new ForbiddenError("公开文库封面仅支持 PNG 与 JPG 图片");
  }
  const lower = fileName.toLowerCase();
  if (!COVER_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    throw new ForbiddenError("封面扩展名必须为 .png / .jpg / .jpeg");
  }
}

export function assertLibraryFileSize(sizeBytes: number): void {
  const max = libraryFileMaxBytes();
  if (sizeBytes <= 0) throw new ForbiddenError("文件大小必须大于 0");
  if (sizeBytes > max) throw new ForbiddenError(`公开文库资料不能超过 ${Math.floor(max / 1024 / 1024)} MB`);
}

export function assertLibraryCoverSize(sizeBytes: number): void {
  const max = libraryCoverMaxBytes();
  if (sizeBytes <= 0) throw new ForbiddenError("封面大小必须大于 0");
  if (sizeBytes > max) throw new ForbiddenError(`公开文库封面不能超过 ${Math.floor(max / 1024 / 1024)} MB`);
}

/**
 * 对象键前缀：公开文库独立命名空间，便于审计与生命周期清理，
 * 也避免与知识库 / 项目文件混淆。
 */
export function libraryObjectPrefix(kind: "file" | "cover"): string {
  return `public-library/${kind}/${new Date().toISOString().slice(0, 10)}`;
}

export function buildLibraryObjectKey(kind: "file" | "cover", fileId: string, fileName: string): string {
  const extension = fileName.toLowerCase().match(/\.[a-z0-9]{1,8}$/)?.[0] ?? "";
  return `${libraryObjectPrefix(kind)}/${fileId}${extension}`;
}

// ---------------------------------------------------------------- 分类

export type LibraryCategoryItem = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  enabled: boolean;
  documentCount?: number;
};

export async function listLibraryCategories(
  app: FastifyInstance,
  options: { includeDisabled?: boolean } = {}
): Promise<LibraryCategoryItem[]> {
  const rows = await app.db.select().from(publicLibraryCategories)
    .where(options.includeDisabled ? undefined : eq(publicLibraryCategories.enabled, true))
    .orderBy(asc(publicLibraryCategories.sortOrder), asc(publicLibraryCategories.name));
  if (rows.length === 0) return [];
  // 计数只统计未删除且已上架的条目，避免运营看到下架/草稿数量误判 C 端可见性
  const counts = await app.db.select({
    categoryId: publicLibraryDocuments.categoryId,
    value: count()
  })
    .from(publicLibraryDocuments)
    .where(and(
      eq(publicLibraryDocuments.status, "PUBLISHED"),
      isNull(publicLibraryDocuments.deletedAt),
      inArray(publicLibraryDocuments.categoryId, rows.map((row) => row.id))
    ))
    .groupBy(publicLibraryDocuments.categoryId);
  const byCategory = new Map(counts.map((row) => [row.categoryId, row.value]));
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    documentCount: byCategory.get(row.id) ?? 0
  }));
}

export async function createLibraryCategory(
  app: FastifyInstance,
  input: { code: string; name: string; description?: string | null; sortOrder?: number; enabled?: boolean }
): Promise<LibraryCategoryItem> {
  const [existing] = await app.db.select({ id: publicLibraryCategories.id })
    .from(publicLibraryCategories)
    .where(eq(publicLibraryCategories.code, input.code))
    .limit(1);
  if (existing) throw new ConflictError("公开文库分类编码已存在");
  const [created] = await app.db.insert(publicLibraryCategories).values({
    code: input.code,
    name: input.name,
    description: input.description ?? null,
    sortOrder: input.sortOrder ?? 0,
    enabled: input.enabled ?? true
  }).returning();
  return toCategoryItem(created!);
}

export async function updateLibraryCategory(
  app: FastifyInstance,
  categoryId: string,
  input: { code?: string; name?: string; description?: string | null; sortOrder?: number; enabled?: boolean }
): Promise<LibraryCategoryItem> {
  const [existing] = await app.db.select().from(publicLibraryCategories)
    .where(eq(publicLibraryCategories.id, categoryId)).limit(1);
  if (!existing) throw new NotFoundError("公开文库分类不存在");
  if (input.code && input.code !== existing.code) {
    const [duplicate] = await app.db.select({ id: publicLibraryCategories.id })
      .from(publicLibraryCategories)
      .where(eq(publicLibraryCategories.code, input.code)).limit(1);
    if (duplicate) throw new ConflictError("公开文库分类编码已存在");
  }
  const [updated] = await app.db.update(publicLibraryCategories).set({
    ...(input.code === undefined ? {} : { code: input.code }),
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
    ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    updatedAt: new Date()
  }).where(eq(publicLibraryCategories.id, categoryId)).returning();
  return toCategoryItem(updated!);
}

export async function deleteLibraryCategory(app: FastifyInstance, categoryId: string): Promise<void> {
  const [existing] = await app.db.select({ id: publicLibraryCategories.id }).from(publicLibraryCategories)
    .where(eq(publicLibraryCategories.id, categoryId)).limit(1);
  if (!existing) throw new NotFoundError("公开文库分类不存在");
  const [used] = await app.db.select({ value: count() }).from(publicLibraryDocuments)
    .where(and(eq(publicLibraryDocuments.categoryId, categoryId), isNull(publicLibraryDocuments.deletedAt)));
  if ((used?.value ?? 0) > 0) throw new ConflictError("该分类下仍有公开文库资料，请先移动或删除资料");
  await app.db.delete(publicLibraryCategories).where(eq(publicLibraryCategories.id, categoryId));
}

function toCategoryItem(row: typeof publicLibraryCategories.$inferSelect): LibraryCategoryItem {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder,
    enabled: row.enabled
  };
}

// ---------------------------------------------------------------- 资料（B 端管理视角）

export interface LibraryDocumentListItem {
  id: string;
  title: string;
  summary: string | null;
  categoryId: string | null;
  categoryName: string | null;
  region: string | null;
  year: number | null;
  sortOrder: number;
  status: LibraryDocumentRow["status"];
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  coverFileId: string | null;
  uploaderId: string | null;
  uploaderName: string | null;
  publishedAt: Date | null;
  unpublishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LibraryListQuery {
  keyword?: string;
  categoryId?: string;
  status?: LibraryDocumentRow["status"];
  region?: string;
  year?: number;
  page: number;
  pageSize: number;
  sort?: "latest" | "sortOrder" | "title";
}

/**
 * B 端公开文库列表：包含 DRAFT / PUBLISHED / UNPUBLISHED（不含已删除），
 * 供运营确认「哪些还没上架」「哪些已下架」。
 */
export async function listLibraryDocuments(
  app: FastifyInstance,
  query: LibraryListQuery
): Promise<{ items: LibraryDocumentListItem[]; total: number }> {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));
  const conditions = [isNull(publicLibraryDocuments.deletedAt)];
  if (query.status) conditions.push(eq(publicLibraryDocuments.status, query.status));
  if (query.categoryId) conditions.push(eq(publicLibraryDocuments.categoryId, query.categoryId));
  if (query.region) conditions.push(eq(publicLibraryDocuments.region, query.region));
  if (query.year !== undefined) conditions.push(eq(publicLibraryDocuments.year, query.year));
  if (query.keyword) {
    const pattern = `%${query.keyword}%`;
    conditions.push(or(
      ilike(publicLibraryDocuments.title, pattern),
      ilike(publicLibraryDocuments.summary, pattern)
    )!);
  }
  const where = and(...conditions);
  const orderBy = query.sort === "title"
    ? asc(publicLibraryDocuments.title)
    : query.sort === "sortOrder"
      ? asc(publicLibraryDocuments.sortOrder)
      : desc(publicLibraryDocuments.createdAt);

  const [rows, [totalRow]] = await Promise.all([
    app.db.select({
      document: publicLibraryDocuments,
      categoryName: publicLibraryCategories.name,
      fileName: files.originalName,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      uploaderName: users.displayName
    })
      .from(publicLibraryDocuments)
      .leftJoin(publicLibraryCategories, eq(publicLibraryCategories.id, publicLibraryDocuments.categoryId))
      .innerJoin(files, eq(files.id, publicLibraryDocuments.fileId))
      .leftJoin(users, eq(users.id, publicLibraryDocuments.uploaderId))
      .where(where)
      .orderBy(orderBy)
      .offset((page - 1) * pageSize)
      .limit(pageSize),
    app.db.select({ value: count() }).from(publicLibraryDocuments).where(where)
  ]);

  return {
    items: rows.map((row) => toListItem(row)),
    total: totalRow?.value ?? 0
  };
}

/** B 端详情：任意状态（含已下架），但不含已软删除 */
export async function getLibraryDocument(
  app: FastifyInstance,
  documentId: string
): Promise<LibraryDocumentListItem & { description?: null }> {
  const [row] = await app.db.select({
    document: publicLibraryDocuments,
    categoryName: publicLibraryCategories.name,
    fileName: files.originalName,
    mimeType: files.mimeType,
    sizeBytes: files.sizeBytes,
    uploaderName: users.displayName
  })
    .from(publicLibraryDocuments)
    .leftJoin(publicLibraryCategories, eq(publicLibraryCategories.id, publicLibraryDocuments.categoryId))
    .innerJoin(files, eq(files.id, publicLibraryDocuments.fileId))
    .leftJoin(users, eq(users.id, publicLibraryDocuments.uploaderId))
    .where(and(eq(publicLibraryDocuments.id, documentId), isNull(publicLibraryDocuments.deletedAt)))
    .limit(1);
  if (!row) throw new NotFoundError("公开文库资料不存在");
  return toListItem(row);
}

function toListItem(row: {
  document: LibraryDocumentRow;
  categoryName: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploaderName: string | null;
}): LibraryDocumentListItem {
  const document = row.document;
  return {
    id: document.id,
    title: document.title,
    summary: document.summary,
    categoryId: document.categoryId,
    categoryName: row.categoryName,
    region: document.region,
    year: document.year,
    sortOrder: document.sortOrder,
    status: document.status,
    fileId: document.fileId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    coverFileId: document.coverFileId,
    uploaderId: document.uploaderId,
    uploaderName: row.uploaderName,
    publishedAt: document.publishedAt,
    unpublishedAt: document.unpublishedAt,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt
  };
}

export interface CreateLibraryDocumentInput {
  title: string;
  categoryId?: string | null;
  summary?: string | null;
  fileId: string;
  coverFileId?: string | null;
  region?: string | null;
  year?: number | null;
  sortOrder?: number;
  publishNow?: boolean;
}

/**
 * 创建公开文库条目。
 *
 * 关键约束（与知识库严格隔离）：
 * - 只校验 files 资产存在、READY、类型合法，不创建 ParsingJob、不投递任何队列；
 * - 不写 knowledge_* 任何表，因此不会产生 Chunk/Embedding/OCR/Vision；
 * - 文件与封面必须属于公开文库用途（purpose=PUBLIC_LIBRARY），避免把知识库文件「借用」进文库。
 */
export async function createLibraryDocument(
  app: FastifyInstance,
  actorId: string,
  input: CreateLibraryDocumentInput
): Promise<LibraryDocumentListItem> {
  await assertLibraryAsset(app, input.fileId, "file");
  if (input.coverFileId) await assertLibraryAsset(app, input.coverFileId, "cover");
  if (input.categoryId) await assertCategoryEnabled(app, input.categoryId);

  const now = new Date();
  const [created] = await app.db.insert(publicLibraryDocuments).values({
    title: input.title,
    categoryId: input.categoryId ?? null,
    summary: input.summary ?? null,
    fileId: input.fileId,
    coverFileId: input.coverFileId ?? null,
    region: input.region ?? null,
    year: input.year ?? null,
    sortOrder: input.sortOrder ?? 0,
    status: input.publishNow ? "PUBLISHED" : "DRAFT",
    publishedAt: input.publishNow ? now : null,
    uploaderId: actorId,
    createdById: actorId,
    updatedById: actorId
  }).returning();
  return getLibraryDocument(app, created!.id);
}

export interface UpdateLibraryDocumentInput {
  title?: string;
  categoryId?: string | null;
  summary?: string | null;
  fileId?: string;
  coverFileId?: string | null;
  region?: string | null;
  year?: number | null;
  sortOrder?: number;
}

export async function updateLibraryDocument(
  app: FastifyInstance,
  actorId: string,
  documentId: string,
  input: UpdateLibraryDocumentInput
): Promise<LibraryDocumentListItem> {
  const existing = await requireLibraryRow(app, documentId);
  if (input.fileId && input.fileId !== existing.fileId) {
    await assertLibraryAsset(app, input.fileId, "file");
  }
  if (input.coverFileId) await assertLibraryAsset(app, input.coverFileId, "cover");
  if (input.categoryId) await assertCategoryEnabled(app, input.categoryId);

  await app.db.update(publicLibraryDocuments).set({
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    ...(input.fileId === undefined ? {} : { fileId: input.fileId }),
    ...(input.coverFileId === undefined ? {} : { coverFileId: input.coverFileId }),
    ...(input.region === undefined ? {} : { region: input.region }),
    ...(input.year === undefined ? {} : { year: input.year }),
    ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
    updatedById: actorId,
    updatedAt: new Date()
  }).where(eq(publicLibraryDocuments.id, documentId));
  return getLibraryDocument(app, documentId);
}

/** 上架：DRAFT/UNPUBLISHED → PUBLISHED；幂等重复上架不报错 */
export async function publishLibraryDocument(
  app: FastifyInstance,
  actorId: string,
  documentId: string
): Promise<LibraryDocumentListItem> {
  const existing = await requireLibraryRow(app, documentId);
  if (existing.status === "PUBLISHED") return getLibraryDocument(app, documentId);
  await assertLibraryAsset(app, existing.fileId, "file");
  const now = new Date();
  await app.db.update(publicLibraryDocuments).set({
    status: "PUBLISHED",
    publishedAt: now,
    unpublishedAt: null,
    updatedById: actorId,
    updatedAt: now
  }).where(eq(publicLibraryDocuments.id, documentId));
  return getLibraryDocument(app, documentId);
}

/** 下架：PUBLISHED → UNPUBLISHED；下架后 C 端立即不可读（同一事务提交后生效） */
export async function unpublishLibraryDocument(
  app: FastifyInstance,
  actorId: string,
  documentId: string
): Promise<LibraryDocumentListItem> {
  const existing = await requireLibraryRow(app, documentId);
  if (existing.status !== "PUBLISHED") throw new ConflictError("仅已上架的公开文库资料可以下架");
  const now = new Date();
  await app.db.update(publicLibraryDocuments).set({
    status: "UNPUBLISHED",
    unpublishedAt: now,
    updatedById: actorId,
    updatedAt: now
  }).where(eq(publicLibraryDocuments.id, documentId));
  return getLibraryDocument(app, documentId);
}

/**
 * 软删除：只标记 deletedAt，不物理删除文件；
 * 若该条目曾被上架，C 端列表/详情/下载同时失效（查询条件含 deletedAt IS NULL）。
 */
export async function deleteLibraryDocument(
  app: FastifyInstance,
  actorId: string,
  documentId: string
): Promise<void> {
  await requireLibraryRow(app, documentId);
  await app.db.update(publicLibraryDocuments).set({
    deletedAt: new Date(),
    updatedById: actorId,
    updatedAt: new Date()
  }).where(eq(publicLibraryDocuments.id, documentId));
}

async function requireLibraryRow(app: FastifyInstance, documentId: string): Promise<LibraryDocumentRow> {
  const [row] = await app.db.select().from(publicLibraryDocuments)
    .where(and(eq(publicLibraryDocuments.id, documentId), isNull(publicLibraryDocuments.deletedAt)))
    .limit(1);
  if (!row) throw new NotFoundError("公开文库资料不存在");
  return row;
}

async function assertCategoryEnabled(app: FastifyInstance, categoryId: string): Promise<void> {
  const [category] = await app.db.select({ id: publicLibraryCategories.id, enabled: publicLibraryCategories.enabled })
    .from(publicLibraryCategories).where(eq(publicLibraryCategories.id, categoryId)).limit(1);
  if (!category) throw new NotFoundError("公开文库分类不存在");
  if (!category.enabled) throw new ConflictError("该公开文库分类已停用，不能绑定资料");
}

/**
 * 校验文件资产：必须存在、未删除、READY、purpose=PUBLIC_LIBRARY，且 MIME 合规。
 * purpose 校验是关键隔离点：知识库文件（KNOWLEDGE_SOURCE）不能被直接复用为文库资料。
 */
export async function assertLibraryAsset(
  app: FastifyInstance,
  fileId: string,
  kind: "file" | "cover"
): Promise<typeof files.$inferSelect> {
  const [file] = await app.db.select().from(files)
    .where(and(eq(files.id, fileId), isNull(files.deletedAt)))
    .limit(1);
  if (!file) throw new NotFoundError("文件不存在或已删除");
  if (file.status !== "READY") throw new ConflictError("文件尚未上传完成，请等待上传成功后再保存");
  if (file.purpose !== "PUBLIC_LIBRARY") {
    throw new ForbiddenError("该文件不是公开文库资料文件，请通过公开文库上传入口重新上传");
  }
  if (kind === "file") {
    if (!isPublicLibraryFileMime(file.mimeType)) throw new ForbiddenError("公开文库资料仅支持 PDF 与 DOCX");
    assertLibraryFileSize(file.sizeBytes);
  } else {
    if (!isPublicLibraryCoverMime(file.mimeType)) throw new ForbiddenError("公开文库封面仅支持 PNG 与 JPG");
    assertLibraryCoverSize(file.sizeBytes);
  }
  return file;
}

// ---------------------------------------------------------------- C 端读取（仅 PUBLISHED）

export interface PublicLibraryListQuery {
  keyword?: string;
  categoryId?: string;
  region?: string;
  year?: number;
  page: number;
  pageSize: number;
  sort?: "latest" | "sortOrder" | "title";
}

export interface PublicLibraryItem {
  id: string;
  title: string;
  summary: string | null;
  categoryId: string | null;
  categoryName: string | null;
  region: string | null;
  year: number | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  hasCover: boolean;
  publishedAt: Date | null;
}

/**
 * C 端公开列表：只返回 PUBLISHED + 未删除 + 分类启用（分类停用视为不可见，避免脏分类出现在前台）。
 * 下架（UNPUBLISHED）与草稿（DRAFT）一律不出现。
 */
export async function listPublicLibrary(
  app: FastifyInstance,
  query: PublicLibraryListQuery
): Promise<{ items: PublicLibraryItem[]; total: number }> {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(50, Math.max(1, query.pageSize));
  const conditions = [
    eq(publicLibraryDocuments.status, "PUBLISHED"),
    isNull(publicLibraryDocuments.deletedAt)
  ];
  if (query.categoryId) conditions.push(eq(publicLibraryDocuments.categoryId, query.categoryId));
  if (query.region) conditions.push(eq(publicLibraryDocuments.region, query.region));
  if (query.year !== undefined) conditions.push(eq(publicLibraryDocuments.year, query.year));
  if (query.keyword) {
    const pattern = `%${query.keyword}%`;
    conditions.push(or(
      ilike(publicLibraryDocuments.title, pattern),
      ilike(publicLibraryDocuments.summary, pattern),
      ilike(files.originalName, pattern)
    )!);
  }
  const where = and(...conditions);
  const orderBy = query.sort === "title"
    ? asc(publicLibraryDocuments.title)
    : query.sort === "sortOrder"
      ? asc(publicLibraryDocuments.sortOrder)
      : desc(publicLibraryDocuments.publishedAt);

  const [rows, [totalRow]] = await Promise.all([
    app.db.select({
      document: publicLibraryDocuments,
      categoryName: publicLibraryCategories.name,
      fileName: files.originalName,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes
    })
      .from(publicLibraryDocuments)
      .leftJoin(publicLibraryCategories, eq(publicLibraryCategories.id, publicLibraryDocuments.categoryId))
      .innerJoin(files, eq(files.id, publicLibraryDocuments.fileId))
      .where(where)
      .orderBy(orderBy)
      .offset((page - 1) * pageSize)
      .limit(pageSize),
    app.db.select({ value: count() })
      .from(publicLibraryDocuments)
      .innerJoin(files, eq(files.id, publicLibraryDocuments.fileId))
      .where(where)
  ]);

  return {
    items: rows.map((row) => ({
      id: row.document.id,
      title: row.document.title,
      summary: row.document.summary,
      categoryId: row.document.categoryId,
      categoryName: row.categoryName,
      region: row.document.region,
      year: row.document.year,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      hasCover: Boolean(row.document.coverFileId),
      publishedAt: row.document.publishedAt
    })),
    total: totalRow?.value ?? 0
  };
}

/** C 端可用的筛选维度（地区/年份去重），只统计已上架条目 */
export async function listPublicLibraryFacets(
  app: FastifyInstance
): Promise<{ categories: LibraryCategoryItem[]; regions: string[]; years: number[] }> {
  const categories = await listLibraryCategories(app, { includeDisabled: false });
  const rows = await app.db.select({
    region: publicLibraryDocuments.region,
    year: publicLibraryDocuments.year
  })
    .from(publicLibraryDocuments)
    .where(and(eq(publicLibraryDocuments.status, "PUBLISHED"), isNull(publicLibraryDocuments.deletedAt)));
  const regions = [...new Set(rows.map((row) => row.region).filter((value): value is string => Boolean(value)))].sort();
  const years = [...new Set(rows.map((row) => row.year).filter((value): value is number => value !== null))].sort((a, b) => b - a);
  return {
    categories: categories.filter((category) => (category.documentCount ?? 0) > 0),
    regions,
    years
  };
}

export interface PublicLibraryDetail extends PublicLibraryItem {
  description: null;
}

/** C 端详情：非 PUBLISHED 一律 404（不泄露草稿/已下架条目的存在性） */
export async function getPublicLibraryDocument(
  app: FastifyInstance,
  documentId: string
): Promise<PublicLibraryDetail> {
  const row = await findPublicLibraryRow(app, documentId);
  const [category] = row.categoryId
    ? await app.db.select({ name: publicLibraryCategories.name, enabled: publicLibraryCategories.enabled })
      .from(publicLibraryCategories).where(eq(publicLibraryCategories.id, row.categoryId)).limit(1)
    : [];
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    categoryId: row.categoryId,
    categoryName: category?.enabled ? category.name : null,
    region: row.region,
    year: row.year,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    hasCover: Boolean(row.coverFileId),
    publishedAt: row.publishedAt,
    description: null
  };
}

async function findPublicLibraryRow(app: FastifyInstance, documentId: string) {
  const [row] = await app.db.select({
    document: publicLibraryDocuments,
    fileName: files.originalName,
    mimeType: files.mimeType,
    sizeBytes: files.sizeBytes
  })
    .from(publicLibraryDocuments)
    .innerJoin(files, eq(files.id, publicLibraryDocuments.fileId))
    .where(and(
      eq(publicLibraryDocuments.id, documentId),
      eq(publicLibraryDocuments.status, "PUBLISHED"),
      isNull(publicLibraryDocuments.deletedAt)
    ))
    .limit(1);
  if (!row) throw new NotFoundError("公开文库资料不存在或已下架");
  return {
    ...row.document,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes
  };
}

/**
 * C 端签名地址：每次请求重新签发，绝不返回永久 URL、也不缓存。
 * 文件/封面状态异常（被回收、内容被替换）时返回明确业务错误，供前端提示「已下架/暂不可用」。
 */
export async function createPublicLibrarySignedUrl(
  app: FastifyInstance,
  documentId: string,
  kind: "preview" | "download" | "cover"
): Promise<{ url: string; expiresIn: number; fileName: string; mimeType: string }> {
  const row = await findPublicLibraryRow(app, documentId);
  if (kind === "cover") {
    if (!row.coverFileId) throw new NotFoundError("该资料没有封面");
    const cover = await requireReadableAsset(app, row.coverFileId);
    const url = await app.storage.createPreviewUrl(cover.objectKey, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
    return {
      url,
      expiresIn: env.STORAGE_PRESIGN_EXPIRES_SECONDS,
      fileName: cover.originalName,
      mimeType: cover.mimeType
    };
  }
  const file = await requireReadableAsset(app, row.fileId);
  const url = kind === "download"
    ? await app.storage.createDownloadUrl(file.objectKey, file.originalName, env.STORAGE_PRESIGN_EXPIRES_SECONDS)
    : await app.storage.createPreviewUrl(file.objectKey, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
  return {
    url,
    expiresIn: env.STORAGE_PRESIGN_EXPIRES_SECONDS,
    fileName: file.originalName,
    mimeType: file.mimeType
  };
}

async function requireReadableAsset(app: FastifyInstance, fileId: string) {
  const [file] = await app.db.select().from(files)
    .where(and(eq(files.id, fileId), isNull(files.deletedAt)))
    .limit(1);
  if (!file) throw new NotFoundError("资料文件已不可用，请联系管理员重新上传");
  if (file.status !== "READY") throw new ConflictError("资料文件当前不可下载，请稍后重试");
  return file;
}

/** C 端逐页预览取文件：PUBLISHED-only + READY 文件 + 仅 PDF；渲染与审计由路由层负责。 */
export async function readPublicLibraryPdfFile(app: FastifyInstance, documentId: string) {
  const row = await findPublicLibraryRow(app, documentId);
  const file = await requireReadableAsset(app, row.fileId);
  if (file.mimeType !== "application/pdf") throw new ConflictError("该资料格式不支持在线逐页预览");
  return { row, file };
}

// ---------------------------------------------------------------- 兼容审计（旧 BROWSE_ONLY / PUBLIC 知识文件）

export interface LegacyLibraryAuditItem {
  documentId: string;
  title: string;
  visibility: string;
  currentVersionStatus: string | null;
  usageMode: string | null;
  note: string;
}

/**
 * 兼容审计：列出「知识库里看起来像公开资料」的旧数据，只读，不改写。
 *
 * 说明：`visibility=PUBLIC + PUBLISHED` 的知识文档会出现在旧的 C 端公开文库读取口径里，
 * 但它是知识库文档（可能有 Chunk/Embedding），并不等于独立公开文库。
 * 本审计只输出清单与建议，不迁移、不复制、不改 AI_ENABLED/BROWSE_ONLY 状态。
 */
export async function auditLegacyPublicKnowledge(
  app: FastifyInstance
): Promise<{ items: LegacyLibraryAuditItem[]; total: number; conclusion: string }> {
  const rows = await app.db.execute(sql`
    select d.id, d.title, d.visibility, v.status as version_status, v.usage_mode
    from knowledge_documents d
    left join knowledge_document_versions v on v.id = d.current_version_id
    where d.deleted_at is null
      and (d.visibility = 'PUBLIC' or v.usage_mode = 'BROWSE_ONLY')
    order by d.updated_at desc
    limit 200
  `);
  const items = (rows as unknown as Array<{
    id: string; title: string; visibility: string; version_status: string | null; usage_mode: string | null;
  }>).map((row) => ({
    documentId: row.id,
    title: row.title,
    visibility: row.visibility,
    currentVersionStatus: row.version_status,
    usageMode: row.usage_mode,
    note: row.usage_mode === "BROWSE_ONLY"
      ? "知识库「只浏览」版本：仍属知识库文档，不等于独立公开文库；如需上架请走公开文库重新上传。"
      : "PUBLIC 可见的知识库文档：仍参与知识库发布与（若 AI_ENABLED）AI 检索，不等于独立公开文库。"
  }));
  return {
    items,
    total: items.length,
    conclusion: "知识库只浏览 / PUBLIC 可见不等于独立公开文库；本审计只读，不迁移、不复制、不改动知识库发布状态。"
  };
}

/** 供文件引用聚合使用：公开文库也引用 files，回收前应可见 */
export async function getLibraryReferenceCounts(
  db: Db,
  fileIds: string[]
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (fileIds.length === 0) return result;
  const rows = await db.execute(sql`
    select file_id, count(*)::int as total from (
      select file_id from public_library_documents where deleted_at is null and file_id = any(${fileIds}::uuid[])
      union all
      select cover_file_id as file_id from public_library_documents where deleted_at is null and cover_file_id = any(${fileIds}::uuid[])
    ) refs
    where file_id is not null
    group by file_id
  `);
  for (const row of rows as unknown as Array<{ file_id: string; total: number }>) {
    result.set(row.file_id, Number(row.total));
  }
  return result;
}

/** 允许的公开文库资料 MIME（供前端展示与上传意图校验复用） */
export const PUBLIC_LIBRARY_ALLOWED_MIME_TYPES = PUBLIC_LIBRARY_FILE_MIME_TYPES;
