/**
 * 文件中心接口（对应 backend `src/modules/files/files.routes.ts`）。
 *
 * 上传是三段式预签名直传，不是 multipart：
 *   1. `createUploadIntent` 申请凭证（带 sha256 时可能直接秒传）
 *   2. `putObjectWithProgress` 把二进制 PUT 到对象存储（不经过后端，不经过 httpClient）
 *   3. `completeFileUpload` 让后端回读校验大小 / SHA-256 / 真实类型
 *
 * 注意：直传 URL 是绝对签名地址，**不能**走 `api`/`httpClient`——签名 URL 不允许携带
 * Authorization、X-Client-Type 或默认 JSON 头，且响应不是统一 `{ success, data }` 包装。
 */
import { api } from '@/api/http/client'
import { HttpRequestError } from '@/types/error'

const FILES_PREFIX = '/api/v1/files'

/** 后端 `file.schemas.ts` 的 MIME 白名单，注意不含 xlsx / zip / csv */
export const SUPPORTED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'application/acad',
  'application/dxf',
] as const

export type SupportedMime = (typeof SUPPORTED_MIME_TYPES)[number]

/** 对应 backend `env.MAX_UPLOAD_BYTES` 默认值，后端超限文案为「文件不能超过 1000 MB」 */
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024

export type UploadPurpose =
  | 'GENERAL'
  | 'CHAT_IMAGE'
  | 'KNOWLEDGE_SOURCE'
  | 'PUBLIC_LIBRARY'

/** 各用途的后端限额（仅用于前端预校验，最终以后端为准） */
export const PURPOSE_LIMITS: Record<
  UploadPurpose,
  { maxBytes: number; mimes: readonly SupportedMime[] }
> = {
  CHAT_IMAGE: {
    maxBytes: Math.min(10 * 1024 * 1024, MAX_UPLOAD_BYTES),
    mimes: ['image/jpeg', 'image/png'],
  },
  GENERAL: { maxBytes: MAX_UPLOAD_BYTES, mimes: SUPPORTED_MIME_TYPES },
  KNOWLEDGE_SOURCE: { maxBytes: MAX_UPLOAD_BYTES, mimes: SUPPORTED_MIME_TYPES },
  PUBLIC_LIBRARY: {
    maxBytes: Math.min(100 * 1024 * 1024, MAX_UPLOAD_BYTES),
    mimes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
}

export interface CreateUploadIntentInput {
  projectId?: string
  purpose?: UploadPurpose
  /** 文件管理上传：独立对象路径，不进入知识库解析 */
  fileCenter?: boolean
  fileName: string
  mimeType: string
  sizeBytes: number
  /** 64 位小写 hex；命中后端已有文件时直接秒传 */
  sha256?: string
}

export interface ReusableFileBrief {
  id: string
  originalName: string
  mimeType: string
  sizeBytes: number
  sha256: string | null
}

export interface ReuseUploadIntent {
  mode: 'REUSE'
  message: string
  fileId: string
  file: ReusableFileBrief
}

export interface UploadIntent {
  mode: 'UPLOAD'
  message: string
  fileId: string
  /** 绝对签名 URL，禁止拼接 baseURL */
  uploadUrl: string
  /** 必须原样用于 PUT，尤其 content-type 参与签名 */
  headers: Record<string, string>
  expiresAt: string
}

export type UploadIntentResult = ReuseUploadIntent | UploadIntent

export interface CompleteUploadResult {
  message: string
  fileId: string
  status?: FileStatus
  /** 进入文档解析队列时返回 */
  taskId?: string
  /** 撞哈希合并时返回，此时 fileId 已是合并目标 */
  duplicateOfFileId?: string
}

export type FileStatus =
  | 'UPLOADING'
  | 'UPLOADED'
  | 'QUEUED'
  | 'PARSING'
  | 'OCR_REQUIRED'
  | 'INDEXING'
  | 'READY'
  | 'FAILED'
  | 'DELETED'
  | 'RECYCLED'

export interface FileRecord {
  id: string
  projectId: string | null
  ownerUserId: string
  originalName: string
  mimeType: string
  sizeBytes: number
  sha256: string | null
  purpose: UploadPurpose
  source: string
  status: FileStatus
  errorMessage: string | null
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  recycledAt: string | null
}

export interface FileAsyncTask {
  id: string
  queueName: string
  jobType: string
  status: string
  errorMessage: string | null
}

export interface FileStatusResult {
  file: FileRecord
  task: FileAsyncTask | null
}

export interface FilePreviewResult {
  fileId: string
  mode: 'INLINE' | 'DOWNLOAD'
  url?: string
  /** 秒 */
  expiresIn?: number
}

export interface FileDownloadResult {
  url: string
  expiresIn: number
}

export function createUploadIntent(
  input: CreateUploadIntentInput,
  signal?: AbortSignal
): Promise<UploadIntentResult> {
  return api.post<UploadIntentResult>(
    `${FILES_PREFIX}/upload-intents`,
    { purpose: 'GENERAL', ...input },
    { signal }
  )
}

export function completeFileUpload(
  fileId: string,
  signal?: AbortSignal
): Promise<CompleteUploadResult> {
  return api.post<CompleteUploadResult>(
    `${FILES_PREFIX}/${encodeURIComponent(fileId)}/complete`,
    undefined,
    { signal }
  )
}

export function fetchFileStatus(
  fileId: string,
  signal?: AbortSignal
): Promise<FileStatusResult> {
  return api.get<FileStatusResult>(
    `${FILES_PREFIX}/${encodeURIComponent(fileId)}/status`,
    { signal }
  )
}

export function fetchFilePreview(fileId: string): Promise<FilePreviewResult> {
  return api.get<FilePreviewResult>(
    `${FILES_PREFIX}/${encodeURIComponent(fileId)}/preview`
  )
}

export function fetchFileDownloadUrl(
  fileId: string
): Promise<FileDownloadResult> {
  return api.get<FileDownloadResult>(
    `${FILES_PREFIX}/${encodeURIComponent(fileId)}/download-url`
  )
}

export function deleteFile(fileId: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${FILES_PREFIX}/${encodeURIComponent(fileId)}`
  )
}

export type FileCenterCategory =
  | 'all'
  | 'image'
  | 'document'
  | 'video'
  | 'audio'
  | 'archive'
  | 'other'
  | 'recycle'

export interface FileCenterItem {
  id: string
  originalName: string
  mimeType: string
  extension: string | null
  sizeBytes: number
  status: FileStatus
  source: string
  projectId: string | null
  ownerUserId: string
  uploaderName: string | null
  referenceCount?: number
  recycledAt: string | null
  createdAt: string
  updatedAt: string
}

export interface FileCenterListResult {
  items: FileCenterItem[]
  total: number
  page: number
  pageSize: number
}

export interface FileCenterSummary {
  usedBytes: number
  fileCount: number
  recycledCount: number
  counts: Record<FileCenterCategory, number>
}

export function fetchFileCenterSummary(
  signal?: AbortSignal
): Promise<FileCenterSummary> {
  return api.get<FileCenterSummary>(`${FILES_PREFIX}/summary`, { signal })
}

export function fetchFileCenterFiles(
  query: {
    keyword?: string
    category?: FileCenterCategory
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal
): Promise<FileCenterListResult> {
  return api.get<FileCenterListResult>(FILES_PREFIX, { params: query, signal })
}

export function renameFile(
  fileId: string,
  originalName: string
): Promise<{ message: string; originalName: string }> {
  return api.patch(`${FILES_PREFIX}/${encodeURIComponent(fileId)}`, {
    originalName,
  })
}

export function recycleFile(fileId: string): Promise<{ message: string }> {
  return api.post(`${FILES_PREFIX}/${encodeURIComponent(fileId)}/recycle`)
}

export function restoreFile(fileId: string): Promise<{ message: string }> {
  return api.post(`${FILES_PREFIX}/${encodeURIComponent(fileId)}/restore`)
}

export function deleteFilePermanently(
  fileId: string
): Promise<{ message: string }> {
  return api.delete(`${FILES_PREFIX}/${encodeURIComponent(fileId)}/permanent`)
}

export interface PutObjectInput {
  url: string
  headers: Record<string, string>
  blob: Blob
  signal?: AbortSignal
  onProgress?: (loaded: number, total: number) => void
}

/** 预签名 PUT 的 403：凭证过期或被篡改，上层可据此重新申请 intent */
export const PRESIGN_EXPIRED_CODE = 'PRESIGN_EXPIRED'

export class PresignPutError extends HttpRequestError {
  readonly reason: typeof PRESIGN_EXPIRED_CODE | 'HTTP'

  constructor(message: string, status: number | undefined, reason: PresignPutError['reason']) {
    super(message, { status })
    this.name = 'PresignPutError'
    this.reason = reason
  }
}

/**
 * 用 XHR 直传对象存储：只有这样才能拿到 upload 进度，也才能完全控制请求头。
 * 任何多余的头（Authorization / X-Client-Type / 默认 JSON Content-Type）都会让 OSS 签名校验失败。
 */
export function putObjectWithProgress({
  url,
  headers,
  blob,
  signal,
  onProgress,
}: PutObjectInput): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('上传已取消', 'AbortError'))
      return
    }

    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url, true)
    xhr.withCredentials = false

    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value)
    }

    const cleanup = () => {
      signal?.removeEventListener('abort', handleAbort)
      xhr.upload.onprogress = null
      xhr.onload = null
      xhr.onerror = null
      xhr.onabort = null
    }

    function handleAbort() {
      xhr.abort()
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded, event.total)
      }
    }

    xhr.onload = () => {
      cleanup()
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }
      const expired = xhr.status === 403
      reject(
        new PresignPutError(
          expired
            ? '上传凭证已失效，正在重新获取'
            : `文件直传失败（${xhr.status}）`,
          xhr.status,
          expired ? PRESIGN_EXPIRED_CODE : 'HTTP'
        )
      )
    }

    xhr.onerror = () => {
      cleanup()
      reject(
        new PresignPutError(
          '文件直传失败，请检查网络或存储跨域配置',
          undefined,
          'HTTP'
        )
      )
    }

    xhr.onabort = () => {
      cleanup()
      reject(new DOMException('上传已取消', 'AbortError'))
    }

    signal?.addEventListener('abort', handleAbort, { once: true })
    xhr.send(blob)
  })
}
