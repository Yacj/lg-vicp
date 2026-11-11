import { formatBytes } from '@/lib/format-bytes'
import type { UploadedFile, UploadRejection } from '../types'
import { matchesAccept, resolveUploadMime } from './mime'

export interface ValidateOptions {
  accept: readonly string[]
  maxSize: number
  maxFiles: number
  maxTotalSize?: number
}

export interface ValidateResult {
  accepted: File[]
  rejections: UploadRejection[]
}

function duplicateKey(name: string, size: number): string {
  return `${name}::${size}`
}

/**
 * 纯函数：把待上传文件按类型 / 大小 / 数量 / 总量 / 队列内重复过滤一遍。
 * 返回被接收的文件与被拒原因，调用方据此渲染错误聚合区。
 */
export function validateFiles(
  incoming: readonly File[],
  existing: readonly UploadedFile[],
  options: ValidateOptions
): ValidateResult {
  const accepted: File[] = []
  const rejections: UploadRejection[] = []

  const seen = new Set(
    existing.map((item) => duplicateKey(item.name, item.size))
  )

  let count = existing.length
  let totalSize = existing.reduce((sum, item) => sum + item.size, 0)

  for (const file of incoming) {
    if (!matchesAccept(file, options.accept)) {
      rejections.push({
        code: 'type',
        fileName: file.name,
        reason: '暂不支持该文件类型',
      })
      continue
    }

    if (!resolveUploadMime(file)) {
      rejections.push({
        code: 'type',
        fileName: file.name,
        reason: '暂不支持该文件类型',
      })
      continue
    }

    if (file.size > options.maxSize) {
      rejections.push({
        code: 'size',
        fileName: file.name,
        reason: `文件不能超过 ${formatBytes(options.maxSize)}`,
      })
      continue
    }

    if (count + 1 > options.maxFiles) {
      rejections.push({
        code: 'count',
        fileName: file.name,
        reason: `最多只能上传 ${options.maxFiles} 个文件`,
      })
      continue
    }

    if (
      options.maxTotalSize !== undefined &&
      totalSize + file.size > options.maxTotalSize
    ) {
      rejections.push({
        code: 'total',
        fileName: file.name,
        reason: `文件总大小不能超过 ${formatBytes(options.maxTotalSize)}`,
      })
      continue
    }

    const key = duplicateKey(file.name, file.size)
    if (seen.has(key)) {
      rejections.push({
        code: 'duplicate',
        fileName: file.name,
        reason: '该文件已在待上传列表中',
      })
      continue
    }

    seen.add(key)
    count += 1
    totalSize += file.size
    accepted.push(file)
  }

  return { accepted, rejections }
}
