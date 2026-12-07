import { z } from "zod";

export const supportedMimeTypes = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/svg+xml",
  "application/acad",
  "application/dxf"
] as const;

/** 文件管理页额外接受的常见办公、图片、音视频和压缩包类型 */
export const fileCenterMimeTypes = [
  ...supportedMimeTypes,
  "text/plain",
  "text/csv",
  "text/markdown",
  "image/gif",
  "image/webp",
  "application/zip",
  "application/x-zip-compressed",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "video/mp4",
  "video/quicktime",
  "audio/mpeg",
  "audio/wav",
  "audio/mp4"
] as const;

/**
 * 用声明类型和文件头识别结果得到可落库的 MIME。
 * 纯文本类文件经常识别不出，或被识别成 text/plain，此时保留 csv / markdown 声明。
 */
export function resolveStoredMime(declared: string, detected: string | undefined, allowed: readonly string[]): string | null {
  if (!detected || detected === declared) {
    return allowed.includes(declared) ? declared : null;
  }
  const textAlias = detected === "text/plain"
    && (declared === "text/csv" || declared === "text/markdown" || declared === "text/plain");
  if (textAlias && allowed.includes(declared)) return declared;
  return allowed.includes(detected) ? detected : null;
}

export const filePurposeSchema = z.enum(["GENERAL", "CHAT_IMAGE", "KNOWLEDGE_SOURCE", "PUBLIC_LIBRARY"]);

export const createUploadIntentBodySchema = z.object({
  projectId: z.uuid("项目 ID 格式不正确").optional(),
  purpose: filePurposeSchema.default("GENERAL"),
  fileCenter: z.boolean().optional(),
  fileName: z.string().trim().min(1, "请输入文件名").max(255, "文件名不能超过 255 个字符"),
  mimeType: z.string().trim().min(1, "请提供文件类型").max(160),
  sizeBytes: z.number().int().positive("文件大小必须大于 0"),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 格式不正确").optional()
}).superRefine((value, ctx) => {
  const allowed: readonly string[] = value.fileCenter ? fileCenterMimeTypes : supportedMimeTypes;
  if (!allowed.includes(value.mimeType)) {
    ctx.addIssue({ code: "custom", path: ["mimeType"], message: "暂不支持该文件类型" });
  }
  // 公开文库资料：只允许 PDF/DOCX，且扩展名必须与 MIME 一致；封面走同一 purpose + 图片 MIME
  if (value.purpose !== "PUBLIC_LIBRARY") return;
  const lower = value.fileName.toLowerCase();
  const isDoc = value.mimeType === "application/pdf" || value.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const isCover = value.mimeType === "image/png" || value.mimeType === "image/jpeg";
  if (!isDoc && !isCover) {
    ctx.addIssue({
      code: "custom",
      path: ["mimeType"],
      message: "公开文库仅支持 PDF、DOCX 资料文件，或 PNG/JPG 封面"
    });
    return;
  }
  if (isDoc && !(lower.endsWith(".pdf") || lower.endsWith(".docx"))) {
    ctx.addIssue({
      code: "custom",
      path: ["fileName"],
      message: "公开文库资料扩展名必须为 .pdf 或 .docx"
    });
  }
  if (isCover && !(lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg"))) {
    ctx.addIssue({
      code: "custom",
      path: ["fileName"],
      message: "公开文库封面扩展名必须为 .png / .jpg / .jpeg"
    });
  }
});

export const fileParamsSchema = z.object({ id: z.uuid("文件 ID 格式不正确") });

/** 文件中心列表 / FilePicker 查询条件 */
export const fileCenterListQuerySchema = z.object({
  keyword: z.string().trim().max(120, "关键词不能超过 120 个字符").optional(),
  mimeType: z.string().trim().max(160).optional(),
  extension: z.string().trim().max(12).optional(),
  source: z.enum(["USER_UPLOAD", "BATCH_IMPORT", "CRAWLER", "INTERNAL_API", "THERMAL_IMPORT", "COLLECTION"], "文件来源不正确").optional(),
  status: z.enum(["UPLOADING", "UPLOADED", "QUEUED", "PARSING", "OCR_REQUIRED", "INDEXING", "READY", "FAILED", "RECYCLED"], "文件状态不正确").optional(),
  projectId: z.uuid("项目 ID 格式不正确").optional(),
  createdFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").optional(),
  createdTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").optional(),
  sort: z.enum(["createdAt", "sizeBytes", "originalName"], "排序字段不正确").optional(),
  includeRecycled: z.string().optional(),
  category: z.enum(["all", "image", "document", "video", "audio", "archive", "other", "recycle"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100, "每页最多 100 条").default(20)
});

export const renameFileBodySchema = z.object({
  originalName: z.string().trim().min(1, "请输入文件名").max(255, "文件名不能超过 255 个字符")
});

/** 最近使用（FilePicker 默认页签） */
export const fileRecentQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(50, "最多返回 50 条").optional()
});
