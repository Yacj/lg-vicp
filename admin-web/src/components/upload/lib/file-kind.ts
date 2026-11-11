import {
  DraftingCompass,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Ruler,
  type LucideIcon,
} from 'lucide-react'
import { extensionOf, mimeOfExtension, resolveUploadMime } from './mime'

export interface FileKind {
  Icon: LucideIcon
  /** 图标底方块的颜色对，固定完整类名，禁止拼接 */
  tileClass: string
  label: string
}

const KIND_BY_MIME: Record<string, FileKind> = {
  'application/acad': {
    Icon: DraftingCompass,
    label: 'DWG',
    tileClass: 'bg-warning-bg text-warning',
  },
  'application/dxf': {
    Icon: Ruler,
    label: 'DXF',
    tileClass: 'bg-warning-bg text-warning',
  },
  'application/pdf': {
    Icon: FileText,
    label: 'PDF',
    tileClass: 'bg-destructive-bg text-destructive',
  },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    Icon: FileText,
    label: 'DOCX',
    tileClass: 'bg-info-bg text-info',
  },
  'image/jpeg': {
    Icon: FileImage,
    label: 'JPEG',
    tileClass: 'bg-success-bg text-success',
  },
  'image/png': {
    Icon: FileImage,
    label: 'PNG',
    tileClass: 'bg-success-bg text-success',
  },
  'image/svg+xml': {
    Icon: FileImage,
    label: 'SVG',
    tileClass: 'bg-success-bg text-success',
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    Icon: FileSpreadsheet,
    label: 'XLSX',
    tileClass: 'bg-success-bg text-success',
  },
  'application/vnd.ms-excel': {
    Icon: FileSpreadsheet,
    label: 'XLS',
    tileClass: 'bg-success-bg text-success',
  },
  'text/csv': {
    Icon: FileSpreadsheet,
    label: 'CSV',
    tileClass: 'bg-success-bg text-success',
  },
}

/** 文件中心的 MIME 白名单不含表格类，扩展名兜底要单独兜一层 */
const KIND_BY_EXTENSION: Record<string, FileKind> = {
  csv: KIND_BY_MIME['text/csv'],
  xls: KIND_BY_MIME['application/vnd.ms-excel'],
  xlsx: KIND_BY_MIME[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ],
}

const FALLBACK: FileKind = {
  Icon: File,
  label: '文件',
  tileClass: 'bg-fill text-fg-tertiary',
}

/** 按 MIME 取图标；MIME 缺失时按扩展名兜底 */
export function fileKindOf(mime: string, fileName = ''): FileKind {
  const byMime = KIND_BY_MIME[mime]
  if (byMime) {
    return byMime
  }

  const extension = extensionOf(fileName)
  const byExtension = KIND_BY_EXTENSION[extension]
  if (byExtension) {
    return byExtension
  }

  const fallbackMime = mimeOfExtension(extension)
  if (fallbackMime && KIND_BY_MIME[fallbackMime]) {
    return KIND_BY_MIME[fallbackMime]
  }

  return FALLBACK
}

export function isImageMime(mime: string, fileName = ''): boolean {
  if (mime.startsWith('image/')) {
    return true
  }
  const resolved = resolveUploadMime({ name: fileName, type: mime })
  return resolved?.startsWith('image/') ?? false
}

export function isPdfMime(mime: string, fileName = ''): boolean {
  if (mime === 'application/pdf') {
    return true
  }
  return mimeOfExtension(extensionOf(fileName)) === 'application/pdf'
}
