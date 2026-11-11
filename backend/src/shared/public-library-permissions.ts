/**
 * 独立公开文库权限码常量（与 src/db/seed.ts permissionSeeds 保持一致）。
 *
 * 公开文库是「B 端上传管理 → C 端浏览/预览/下载」的独立资料域：
 * - 不属于知识库，不产生 Knowledge Chunk / Embedding / OCR / Vision 任务；
 * - 不进入小格 AI 检索（检索只读 knowledge_documents 的已发布版本）；
 * - 与采集数据表（collection_*）也不共用归属。
 *
 * 因此权限码单独使用 system:library:* 命名空间，不复用 system:knowledge:*，
 * 避免「有知识库权限」被误当成「可以管理公开文库」。
 */
export const PUBLIC_LIBRARY_PERMISSIONS = {
  LIST: "system:library:list",
  CREATE: "system:library:add",
  UPDATE: "system:library:edit",
  DELETE: "system:library:remove",
  PUBLISH: "system:library:publish"
} as const;

export type PublicLibraryPermission =
  (typeof PUBLIC_LIBRARY_PERMISSIONS)[keyof typeof PUBLIC_LIBRARY_PERMISSIONS];

/** 权限码种子元数据（与 src/db/seed.ts permissionSeeds 合并写入，单一事实源） */
export const PUBLIC_LIBRARY_PERMISSION_SEEDS: ReadonlyArray<{
  code: PublicLibraryPermission;
  name: string;
  resource: string;
  action: string;
}> = [
  { code: PUBLIC_LIBRARY_PERMISSIONS.LIST, name: "查看公开文库", resource: "public_library", action: "list" },
  { code: PUBLIC_LIBRARY_PERMISSIONS.CREATE, name: "新增公开文库资料", resource: "public_library", action: "add" },
  { code: PUBLIC_LIBRARY_PERMISSIONS.UPDATE, name: "编辑公开文库资料", resource: "public_library", action: "edit" },
  { code: PUBLIC_LIBRARY_PERMISSIONS.DELETE, name: "删除公开文库资料", resource: "public_library", action: "remove" },
  { code: PUBLIC_LIBRARY_PERMISSIONS.PUBLISH, name: "公开文库上架/下架", resource: "public_library", action: "publish" }
];

/** 公开文库允许的资料文件类型（PDF / Word），封面另允许位图 */
export const PUBLIC_LIBRARY_FILE_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
] as const;

export const PUBLIC_LIBRARY_COVER_MIME_TYPES = [
  "image/png",
  "image/jpeg"
] as const;

export type PublicLibraryFileMimeType = (typeof PUBLIC_LIBRARY_FILE_MIME_TYPES)[number];
export type PublicLibraryCoverMimeType = (typeof PUBLIC_LIBRARY_COVER_MIME_TYPES)[number];

export function isPublicLibraryFileMime(mimeType: string): mimeType is PublicLibraryFileMimeType {
  return (PUBLIC_LIBRARY_FILE_MIME_TYPES as readonly string[]).includes(mimeType);
}

export function isPublicLibraryCoverMime(mimeType: string): mimeType is PublicLibraryCoverMimeType {
  return (PUBLIC_LIBRARY_COVER_MIME_TYPES as readonly string[]).includes(mimeType);
}

/** 可内联预览的类型：PDF 走浏览器/系统阅读器内联，Word 只能下载 */
export function isPublicLibraryInlinePreviewMime(mimeType: string): boolean {
  return mimeType === "application/pdf" || mimeType.startsWith("image/");
}
