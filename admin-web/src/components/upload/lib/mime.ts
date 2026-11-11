import {
  SUPPORTED_MIME_TYPES,
  type SupportedMime,
} from '@/api/modules/files'

/** 扩展名 → MIME：浏览器对 dwg / dxf 常给空 type，必须按扩展名兜底 */
const EXTENSION_TO_MIME: Record<string, SupportedMime> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  dwg: 'application/acad',
  dxf: 'application/dxf',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
}

/** MIME → 扩展名，用于把 MIME 白名单同时写进 input 的 accept 属性 */
const MIME_TO_EXTENSION: Record<SupportedMime, string> = {
  'application/acad': 'dwg',
  'application/dxf': 'dxf',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
}

export function isSupportedMime(value: string): value is SupportedMime {
  return (SUPPORTED_MIME_TYPES as readonly string[]).includes(value)
}

export function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index >= 0 ? fileName.slice(index + 1).toLowerCase() : ''
}

export function mimeOfExtension(extension: string): SupportedMime | null {
  return EXTENSION_TO_MIME[extension.toLowerCase()] ?? null
}

/**
 * 归一化文件 MIME：优先用浏览器识别的 type，落不到白名单时按扩展名兜底。
 * dwg / dxf 在多数系统上 `file.type` 为空串，只能靠扩展名。
 */
export function resolveUploadMime(file: {
  name: string
  type: string
}): SupportedMime | null {
  if (isSupportedMime(file.type)) {
    return file.type
  }
  return mimeOfExtension(extensionOf(file.name))
}

/**
 * 把 accept 配置转成 input[accept] 的值。
 * 中文环境文件选择框对 MIME 过滤不稳定，所以 MIME 与扩展名同时给。
 */
export function buildAcceptAttr(accept: readonly string[]): string {
  const tokens = new Set<string>()

  for (const raw of accept) {
    const value = raw.trim()
    if (!value) {
      continue
    }
    if (value.startsWith('.')) {
      tokens.add(value.toLowerCase())
      const mime = mimeOfExtension(value.slice(1))
      if (mime) {
        tokens.add(mime)
      }
      continue
    }
    if (isSupportedMime(value)) {
      tokens.add(value)
      const extension = MIME_TO_EXTENSION[value]
      if (extension) {
        tokens.add(`.${extension}`)
      }
      continue
    }
    // image/* 之类的通配原样保留
    tokens.add(value)
  }

  return Array.from(tokens).join(',')
}

/** accept 列表里是否包含该文件（MIME 或扩展名任一命中） */
export function matchesAccept(file: File, accept: readonly string[]): boolean {
  if (accept.length === 0) {
    return true
  }

  const extension = extensionOf(file.name)
  const mime = resolveUploadMime(file)

  return accept.some((raw) => {
    const value = raw.trim().toLowerCase()
    if (!value) {
      return false
    }
    if (value.startsWith('.')) {
      return value.slice(1) === extension
    }
    if (value.endsWith('/*')) {
      return mime !== null && mime.startsWith(value.slice(0, -1))
    }
    return Boolean(mime) && mime === value
  })
}
