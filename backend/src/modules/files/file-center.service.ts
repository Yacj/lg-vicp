import { and, asc, count, desc, eq, gte, ilike, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { files, users } from "../../db/schema.js";
import { AppError } from "../../shared/errors.js";
import path from "node:path";
import { getFileReferenceCounts, getFileReferences } from "./file-reference.service.js";

type Db = FastifyInstance["db"];
type FileRow = typeof files.$inferSelect;

/** 文件中心轻字段：列表/选择器不返回 objectKey、bucket 或任何永久 URL */
export type FileCenterItem = {
  id: string;
  originalName: string;
  mimeType: string;
  extension: string | null;
  sizeBytes: number;
  status: FileRow["status"];
  source: FileRow["source"];
  projectId: string | null;
  ownerUserId: string;
  uploaderName: string | null;
  sha256: string | null;
  errorMessage: string | null;
  referenceCount?: number;
  recycledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export function fileExtension(fileName: string): string | null {
  const extension = path.extname(fileName).toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (!extension) return null;
  return extension.slice(0, 12);
}

function toItem(row: { file: FileRow; uploaderName: string | null }, referenceCount?: number): FileCenterItem {
  return {
    id: row.file.id,
    originalName: row.file.originalName,
    mimeType: row.file.mimeType,
    extension: fileExtension(row.file.originalName),
    sizeBytes: row.file.sizeBytes,
    status: row.file.status,
    source: row.file.source,
    projectId: row.file.projectId,
    ownerUserId: row.file.ownerUserId,
    uploaderName: row.uploaderName,
    sha256: row.file.sha256,
    errorMessage: row.file.errorMessage,
    ...(referenceCount === undefined ? {} : { referenceCount }),
    recycledAt: row.file.recycledAt,
    createdAt: row.file.createdAt,
    updatedAt: row.file.updatedAt
  };
}

export const fileCenterCategories = ["all", "image", "document", "video", "audio", "archive", "other", "recycle"] as const;
export type FileCenterCategory = (typeof fileCenterCategories)[number];

export type FileCenterListQuery = {
  keyword?: string;
  mimeType?: string;
  extension?: string;
  source?: FileRow["source"];
  status?: FileRow["status"];
  projectId?: string;
  createdFrom?: string;
  createdTo?: string;
  sort?: "createdAt" | "sizeBytes" | "originalName";
  includeRecycled?: string;
  category?: FileCenterCategory;
  page?: number;
  pageSize?: number;
};

/** 与列表 SQL 的分类顺序一致：图片优先于文档，避免 svg 被算成文本 */
export function classifyStoredFile(mimeType: string, fileName: string): Exclude<FileCenterCategory, "all" | "recycle"> {
  const extension = fileExtension(fileName)?.slice(1) ?? "";
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("image/") || /^(png|jpe?g|gif|webp|svg|bmp|ico)$/.test(extension)) return "image";
  if (mime.startsWith("video/") || /^(mp4|mov|avi|mkv|webm)$/.test(extension)) return "video";
  if (mime.startsWith("audio/") || /^(mp3|wav|aac|flac|m4a|ogg)$/.test(extension)) return "audio";
  if (/zip|rar|gzip|7z/.test(mime) || /^(zip|rar|7z|tar|gz)$/.test(extension)) return "archive";
  if (mime.startsWith("text/") || /pdf|word|sheet|excel|presentation/.test(mime) || /^(pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf)$/.test(extension)) {
    return "document";
  }
  return "other";
}

function fileCategoryExpression() {
  return sql<string>`case
    when ${files.mimeType} like 'image/%' or ${files.originalName} ~* '\\.(png|jpe?g|gif|webp|svg|bmp|ico)$' then 'image'
    when ${files.mimeType} like 'video/%' or ${files.originalName} ~* '\\.(mp4|mov|avi|mkv|webm)$' then 'video'
    when ${files.mimeType} like 'audio/%' or ${files.originalName} ~* '\\.(mp3|wav|aac|flac|m4a|ogg)$' then 'audio'
    when ${files.mimeType} like '%zip%' or ${files.mimeType} like '%rar%' or ${files.mimeType} like '%gzip%' or ${files.mimeType} like '%7z%' or ${files.originalName} ~* '\\.(zip|rar|7z|tar|gz)$' then 'archive'
    when ${files.mimeType} like 'text/%' or ${files.mimeType} like '%pdf%' or ${files.mimeType} like '%word%' or ${files.mimeType} like '%sheet%' or ${files.mimeType} like '%excel%' or ${files.mimeType} like '%presentation%' or ${files.originalName} ~* '\\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf)$' then 'document'
    else 'other'
  end`;
}

export function assertRenameKeepsExtension(currentName: string, nextName: string) {
  if (fileExtension(currentName) !== fileExtension(nextName)) {
    throw new AppError("FILE_EXTENSION_LOCKED", "不能修改文件扩展名", 400);
  }
}

export type FileCenterSummary = {
  usedBytes: number;
  fileCount: number;
  recycledCount: number;
  counts: Record<FileCenterCategory, number>;
};

/** 文件管理侧栏：按类型计数，回收站单独统计，占用空间不含回收站 */
export async function summarizeCenterFiles(app: FastifyInstance): Promise<FileCenterSummary> {
  const category = fileCategoryExpression();
  const rows = await app.db.select({
    category,
    status: files.status,
    total: count(),
    bytes: sql<number>`coalesce(sum(${files.sizeBytes}), 0)`
  }).from(files).where(isNull(files.deletedAt)).groupBy(category, files.status);

  const counts: Record<FileCenterCategory, number> = {
    all: 0, image: 0, document: 0, video: 0, audio: 0, archive: 0, other: 0, recycle: 0
  };
  let usedBytes = 0;
  for (const row of rows) {
    const amount = Number(row.total ?? 0);
    const bytes = Number(row.bytes ?? 0);
    if (row.status === "RECYCLED") {
      counts.recycle += amount;
      continue;
    }
    if (row.status === "DELETED") continue;
    const key = row.category;
    if (key === "image" || key === "document" || key === "video" || key === "audio" || key === "archive" || key === "other") {
      counts[key] += amount;
    }
    counts.all += amount;
    usedBytes += bytes;
  }
  return { usedBytes, fileCount: counts.all, recycledCount: counts.recycle, counts };
}

/** 文件中心 / FilePicker 列表：B_ADMIN 全平台可见，默认只列 READY 且未删除文件 */
export async function listCenterFiles(
  app: FastifyInstance,
  query: FileCenterListQuery
): Promise<{ items: FileCenterItem[]; total: number; page: number; pageSize: number }> {
  const page = query.page && query.page > 0 ? query.page : 1;
  const pageSize = query.pageSize && query.pageSize > 0 ? Math.min(query.pageSize, 100) : 20;

  const conditions = [isNull(files.deletedAt)];
  const recycledView = query.category === "recycle";
  if (recycledView) {
    conditions.push(eq(files.status, "RECYCLED"));
  } else if (query.status) {
    conditions.push(eq(files.status, query.status));
  } else if (query.includeRecycled === "1") {
    // 回收站视图：RECYCLED + 正常文件一起，前端按 status 区分
  } else {
    conditions.push(ne(files.status, "RECYCLED"));
    conditions.push(ne(files.status, "DELETED"));
  }
  if (!recycledView && query.category && query.category !== "all") {
    conditions.push(sql`${fileCategoryExpression()} = ${query.category}`);
  }
  if (query.keyword) {
    const pattern = `%${query.keyword}%`;
    const keywordCondition = or(
      ilike(files.originalName, pattern),
      ilike(users.displayName, pattern)
    );
    if (keywordCondition) conditions.push(keywordCondition);
  }
  if (query.mimeType) conditions.push(eq(files.mimeType, query.mimeType));
  if (query.extension) {
    // 扩展名过滤：originalName 后缀匹配（忽略大小写，可带点传入）
    conditions.push(ilike(files.originalName, `%.${query.extension.replace(/^\./, "")}`));
  }
  if (query.source) conditions.push(eq(files.source, query.source));
  if (query.projectId) conditions.push(eq(files.projectId, query.projectId));
  if (query.createdFrom) conditions.push(gte(files.createdAt, new Date(`${query.createdFrom}T00:00:00Z`)));
  if (query.createdTo) conditions.push(lte(files.createdAt, new Date(`${query.createdTo}T23:59:59Z`)));

  const where = and(...conditions);
  const orderBy = query.sort === "sizeBytes"
    ? desc(files.sizeBytes)
    : query.sort === "originalName"
      ? asc(files.originalName)
      : desc(files.createdAt);

  const [rows, [totalRow]] = await Promise.all([
    app.db.select({ file: files, uploaderName: users.displayName })
      .from(files)
      .leftJoin(users, eq(users.id, files.ownerUserId))
      .where(where)
      .orderBy(orderBy)
      .offset((page - 1) * pageSize)
      .limit(pageSize),
    app.db.select({ value: count() }).from(files).leftJoin(users, eq(users.id, files.ownerUserId)).where(where)
  ]);

  const referenceCounts = await getFileReferenceCounts(app.db, rows.map((row) => row.file.id));
  return {
    items: rows.map((row) => toItem(row, referenceCounts.get(row.file.id) ?? 0)),
    total: totalRow?.value ?? 0,
    page,
    pageSize
  };
}

/** FilePicker 最近使用：当前用户上传时间倒序的 READY 文件 */
export async function listRecentFiles(app: FastifyInstance, userId: string, limit = 20): Promise<FileCenterItem[]> {
  const rows = await app.db.select({ file: files, uploaderName: users.displayName })
    .from(files)
    .leftJoin(users, eq(users.id, files.ownerUserId))
    .where(and(
      eq(files.ownerUserId, userId),
      eq(files.status, "READY"),
      isNull(files.deletedAt)
    ))
    .orderBy(desc(files.createdAt))
    .limit(Math.min(limit, 50));
  return rows.map((row) => toItem(row, 0));
}

export async function findCenterFile(app: FastifyInstance, fileId: string) {
  const [row] = await app.db.select({ file: files, uploaderName: users.displayName })
    .from(files)
    .leftJoin(users, eq(users.id, files.ownerUserId))
    .where(and(eq(files.id, fileId), isNull(files.deletedAt)))
    .limit(1);
  return row ?? null;
}

/** 文件中心详情（含引用计数） */
export async function getCenterFileDetail(app: FastifyInstance, fileId: string): Promise<FileCenterItem | null> {
  const row = await findCenterFile(app, fileId);
  if (!row) return null;
  const referenceCounts = await getFileReferenceCounts(app.db, [fileId]);
  return toItem(row, referenceCounts.get(fileId) ?? 0);
}

/** SHA256 去重：同内容（哈希一致）且状态 READY 的未删除文件直接复用 */
export async function findReusableFile(app: FastifyInstance, sha256: string, excludeFileId?: string): Promise<FileRow | null> {
  const conditions = [
    eq(files.sha256, sha256.toLowerCase()),
    eq(files.status, "READY"),
    isNull(files.deletedAt)
  ];
  if (excludeFileId) conditions.push(ne(files.id, excludeFileId));
  const [existing] = await app.db.select().from(files).where(and(...conditions)).orderBy(desc(files.createdAt)).limit(1);
  return existing ?? null;
}

const INLINE_PREVIEW_EXTENSIONS = new Set([
  "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg",
  "txt", "csv", "md", "html", "htm",
  "mp4", "mp3"
]);

/** 浏览器能直接打开的类型走 inline；Word、Excel、压缩包仍下载。扩展名用于 MIME 记成 octet-stream 的 HTML/文本。 */
export function canPreviewInline(mimeType: string, fileName: string): boolean {
  const mime = mimeType.toLowerCase();
  if (
    mime.startsWith("image/")
    || mime.startsWith("text/")
    || mime === "application/pdf"
    || mime === "application/xhtml+xml"
    || mime === "video/mp4"
    || mime === "audio/mpeg"
  ) {
    return true;
  }
  const extension = fileExtension(fileName || "")?.slice(1) ?? "";
  return INLINE_PREVIEW_EXTENSIONS.has(extension);
}

/**
 * 文件预览：可内联渲染的类型返回短期签名预览 URL；
 * 其他类型（Word/CAD 等）返回 DOWNLOAD 模式，前端引导走下载。
 * 永远不返回永久公开 URL，签名按需生成。
 */
export async function previewCenterFile(app: FastifyInstance, file: FileRow): Promise<{
  mode: "INLINE" | "DOWNLOAD";
  url?: string;
  expiresIn?: number;
}> {
  if (!canPreviewInline(file.mimeType, file.originalName)) {
    return { mode: "DOWNLOAD" };
  }
  const url = await app.storage.createPreviewUrl(file.objectKey, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
  return { mode: "INLINE", url, expiresIn: env.STORAGE_PRESIGN_EXPIRES_SECONDS };
}

/** 回收保护：被任何业务引用的文件禁止回收 */
export async function assertFileNotReferenced(app: FastifyInstance, fileId: string) {
  const references = await getFileReferences(app.db, fileId, 20);
  if (references.length > 0) {
    throw new AppError("FILE_IN_USE", "文件正在被业务引用，不能回收或删除", 400, {
      errorCode: "FILE_IN_USE",
      references
    });
  }
}
