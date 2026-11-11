/**
 * 独立公开文库契约（后端前缀 `/api/v1/platform/library`）。
 *
 * 边界：只读写 `public_library_*` 与 `files`，不写 `knowledge_*`，
 * 不产生分块/向量/OCR，也不被 AI 检索。与「公开知识（兼容）」不是同一实体，禁止合并。
 */
import type { PageQuery, PageResult } from './api'

export type PublicLibraryStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'

export const publicLibraryStatuses: readonly PublicLibraryStatus[] = [
  'DRAFT',
  'PUBLISHED',
  'UNPUBLISHED',
]

export function publicLibraryStatusLabel(status: PublicLibraryStatus): string {
  if (status === 'PUBLISHED') {
    return '已上架'
  }
  if (status === 'UNPUBLISHED') {
    return '已下架'
  }
  return '草稿'
}

export interface PublicLibraryCategory {
  id: string
  code: string
  name: string
  description: string | null
  sortOrder: number
  enabled: boolean
  /** 已上架资料数，后端按需返回 */
  documentCount?: number
}

export interface PublicLibraryCategoryInput {
  code: string
  name: string
  description?: string | null
  sortOrder?: number
  enabled?: boolean
}

export interface PublicLibraryDocument {
  id: string
  title: string
  summary: string | null
  categoryId: string | null
  categoryName: string | null
  region: string | null
  year: number | null
  sortOrder: number
  status: PublicLibraryStatus
  fileId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  coverFileId: string | null
  uploaderId: string | null
  uploaderName: string | null
  publishedAt: string | null
  unpublishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface PublicLibraryDocumentQuery extends PageQuery {
  keyword?: string
  categoryId?: string
  status?: PublicLibraryStatus
  region?: string
  year?: number
  sort?: 'latest' | 'sortOrder' | 'title'
}

export interface PublicLibraryDocumentInput {
  title: string
  categoryId?: string | null
  summary?: string | null
  fileId: string
  coverFileId?: string | null
  region?: string | null
  year?: number | null
  sortOrder?: number
  /** 仅新增时生效：保存后直接上架 */
  publishNow?: boolean
}

export interface PublicLibraryPreviewResult {
  url: string
  expiresIn: number
  mode: 'INLINE' | 'DOWNLOAD'
  fileName: string
  mimeType: string
}

export type PublicLibraryDocumentPage = PageResult<PublicLibraryDocument>

/** 资料文件允许的类型（与后端一致） */
export const PUBLIC_LIBRARY_FILE_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const

export const PUBLIC_LIBRARY_COVER_MIME_TYPES = [
  'image/png',
  'image/jpeg',
] as const

export const PUBLIC_LIBRARY_FILE_MAX_BYTES = 100 * 1024 * 1024
export const PUBLIC_LIBRARY_COVER_MAX_BYTES = 5 * 1024 * 1024

/** 公开文库权限码（与后端 `public-library-permissions.ts` 一致） */
export const PUBLIC_LIBRARY_PERMISSIONS = {
  create: 'system:library:add',
  delete: 'system:library:remove',
  publish: 'system:library:publish',
  update: 'system:library:edit',
  view: 'system:library:list',
} as const

/** Word 无法在浏览器内联渲染，只能下载 */
export function isPublicLibraryInlineMime(mimeType: string): boolean {
  return mimeType === 'application/pdf' || mimeType.startsWith('image/')
}

export function publicLibraryFileKindLabel(mimeType: string): string {
  if (mimeType === 'application/pdf') {
    return 'PDF'
  }
  if (
    mimeType ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'Word'
  }
  return mimeType || '文件'
}
