/**
 * 公开文库纯展示函数：状态文案/色档、文件类型与体积格式化。
 *
 * 状态由后端 `public_library_status` 枚举给出，前端不自行推断上架条件。
 */
import {
  publicLibraryFileKindLabel,
  publicLibraryStatusLabel,
  type PublicLibraryStatus,
} from '@/types/public-library'

type LibraryBadgeTone =
  'success' | 'warning' | 'info' | 'secondary' | 'destructive-soft'

export function publicLibraryStatusMeta(status: PublicLibraryStatus): {
  label: string
  tone: LibraryBadgeTone
} {
  const label = publicLibraryStatusLabel(status)
  if (status === 'PUBLISHED') {
    return { label, tone: 'success' }
  }
  if (status === 'UNPUBLISHED') {
    return { label, tone: 'warning' }
  }
  return { label, tone: 'secondary' }
}

export function formatLibraryFileSize(
  bytes: number | null | undefined
): string {
  if (!bytes || bytes <= 0) {
    return '—'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 列表副标题：PDF · 2.4 MB · 华北 · 2024 */
export function publicLibraryDocumentMeta(document: {
  mimeType: string
  region: string | null
  sizeBytes: number
  year: number | null
}): string {
  return [
    publicLibraryFileKindLabel(document.mimeType),
    formatLibraryFileSize(document.sizeBytes),
    document.region,
    document.year ? String(document.year) : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
}
