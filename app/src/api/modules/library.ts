import type { ApiPage } from '../types'
import { request } from '../request'

/**
 * C 端公开文库（独立资料域，与知识库/AI 检索无关）。
 *
 * 只读已上架资料：下架/草稿由后端返回 404，前端按「已下架或不存在」提示。
 * 预览/下载地址每次点击都重新申请，绝不缓存或写入消息体。
 */

export interface LibraryDocumentItem {
  id: string
  title: string
  summary: string | null
  categoryId: string | null
  categoryName: string | null
  region: string | null
  year: number | null
  fileName: string
  mimeType: string
  sizeBytes: number
  hasCover: boolean
  publishedAt: string | null
}

export interface LibraryDocumentDetail extends LibraryDocumentItem {
  description: null
}

export interface LibraryCategoryFacet {
  id: string
  code: string
  name: string
  description: string | null
  sortOrder: number
  enabled: boolean
  documentCount?: number
}

export interface LibraryFacets {
  categories: LibraryCategoryFacet[]
  regions: string[]
  years: number[]
}

export interface LibraryListQuery {
  page?: number
  pageSize?: number
  keyword?: string
  categoryId?: string
  region?: string
  year?: number
  sort?: 'latest' | 'sortOrder' | 'title'
}

/** 预览/下载签名结果：expiresIn 为秒，前端只在本次操作内使用，不持久化 */
export interface LibrarySignedUrlResult {
  url: string
  expiresIn: number
  fileName: string
  mimeType: string
  mode?: 'INLINE' | 'DOWNLOAD'
}

export type LibraryPage = ApiPage<LibraryDocumentItem>

export const libraryApi = {
  list(params: LibraryListQuery = {}) {
    return request('GET', '/client/library/documents', { params })
  },

  facets() {
    return request('GET', '/client/library/facets')
  },

  detail(id: string) {
    return request('GET', '/client/library/documents/{id}', { pathParams: { id } })
  },

  previewUrl(id: string) {
    return request('GET', '/client/library/documents/{id}/preview-url', { pathParams: { id } })
  },

  downloadUrl(id: string) {
    return request('GET', '/client/library/documents/{id}/download-url', { pathParams: { id } })
  },

  getPdfPage(id: string, page: number) {
    return request('GET', '/client/library/documents/{id}/pages/{page}', { pathParams: { id, page: String(page) } })
  },
}
