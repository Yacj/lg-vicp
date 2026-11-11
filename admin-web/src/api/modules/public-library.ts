import type {
  PublicLibraryCategory,
  PublicLibraryCategoryInput,
  PublicLibraryDocument,
  PublicLibraryDocumentInput,
  PublicLibraryDocumentPage,
  PublicLibraryDocumentQuery,
  PublicLibraryPreviewResult,
} from '@/types/public-library'
import { api } from '@/api/http/client'

/**
 * 独立公开文库（B 端管理）接口。
 *
 * 与知识库「公开知识（兼容）」的 `fetchPublicLibraryDocuments`（读 knowledge_documents）
 * 不是同一实体：这里只读写 public_library_* 与 files。
 */
const LIBRARY_PREFIX = '/api/v1/platform/library'

/* ===== 分类 ===== */

export function fetchLibraryCategories(
  signal?: AbortSignal
): Promise<{ items: PublicLibraryCategory[]; total: number }> {
  return api.get<{ items: PublicLibraryCategory[]; total: number }>(
    `${LIBRARY_PREFIX}/categories`,
    { signal }
  )
}

export function createLibraryCategory(
  input: PublicLibraryCategoryInput
): Promise<{ category: PublicLibraryCategory }> {
  return api.post<{ category: PublicLibraryCategory }>(
    `${LIBRARY_PREFIX}/categories`,
    input
  )
}

export function updateLibraryCategory(
  categoryId: string,
  input: Partial<PublicLibraryCategoryInput>
): Promise<{ category: PublicLibraryCategory }> {
  return api.patch<{ category: PublicLibraryCategory }>(
    `${LIBRARY_PREFIX}/categories/${encodeURIComponent(categoryId)}`,
    input
  )
}

export function deleteLibraryCategory(
  categoryId: string
): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${LIBRARY_PREFIX}/categories/${encodeURIComponent(categoryId)}`
  )
}

/* ===== 资料 ===== */

export function fetchLibraryDocuments(
  query: PublicLibraryDocumentQuery,
  signal?: AbortSignal
): Promise<PublicLibraryDocumentPage> {
  return api.get<PublicLibraryDocumentPage>(`${LIBRARY_PREFIX}/documents`, {
    params: query,
    signal,
  })
}

export function fetchLibraryDocument(
  documentId: string,
  signal?: AbortSignal
): Promise<{ document: PublicLibraryDocument }> {
  return api.get<{ document: PublicLibraryDocument }>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}`,
    { signal }
  )
}

export function createLibraryDocument(
  input: PublicLibraryDocumentInput
): Promise<{ document: PublicLibraryDocument }> {
  return api.post<{ document: PublicLibraryDocument }>(
    `${LIBRARY_PREFIX}/documents`,
    input
  )
}

export function updateLibraryDocument(
  documentId: string,
  input: Partial<Omit<PublicLibraryDocumentInput, 'publishNow'>>
): Promise<{ document: PublicLibraryDocument }> {
  return api.patch<{ document: PublicLibraryDocument }>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}`,
    input
  )
}

export function publishLibraryDocument(
  documentId: string
): Promise<{ document: PublicLibraryDocument }> {
  return api.post<{ document: PublicLibraryDocument }>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}/publish`
  )
}

export function unpublishLibraryDocument(
  documentId: string
): Promise<{ document: PublicLibraryDocument }> {
  return api.post<{ document: PublicLibraryDocument }>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}/unpublish`
  )
}

export function deleteLibraryDocument(
  documentId: string
): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}`
  )
}

/** 预览地址每次都取临时签名 URL，不缓存 */
export function fetchLibraryPreviewUrl(
  documentId: string,
  signal?: AbortSignal
): Promise<PublicLibraryPreviewResult> {
  return api.get<PublicLibraryPreviewResult>(
    `${LIBRARY_PREFIX}/documents/${encodeURIComponent(documentId)}/preview-url`,
    { signal }
  )
}
