import type { UploadPurpose } from '@/api/modules/files'

/** auto 模式下计算 SHA-256 的体积上限 */
export const HASH_AUTO_MAX_BYTES = 20 * 1024 * 1024
/** 即使显式要求也拒绝计算的硬上限，避免 1GB 文件把主线程与内存打满 */
export const HASH_HARD_MAX_BYTES = 64 * 1024 * 1024
export const HASH_TIMEOUT_MS = 8000

export type Sha256Mode = 'auto' | 'always' | 'never'

export interface HashDeps {
  /** 便于单测注入；默认取 crypto.subtle.digest */
  digest?: (data: ArrayBuffer) => Promise<ArrayBuffer>
  timeoutMs?: number
}

function defaultDigest(): ((data: ArrayBuffer) => Promise<ArrayBuffer>) | null {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    return null
  }
  return (data) => subtle.digest('SHA-256', data)
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * 是否值得计算 SHA-256。
 * `auto` 只在文件不大、且该用途会参与后端去重时计算；其余情况跳过，仅损失秒传。
 */
export function shouldHash(
  size: number,
  purpose: UploadPurpose,
  mode: Sha256Mode
): boolean {
  if (mode === 'never') {
    return false
  }
  if (size > HASH_HARD_MAX_BYTES) {
    return false
  }
  if (mode === 'always') {
    return true
  }
  // PUBLIC_LIBRARY 不参与后端去重，算了也没用
  if (purpose === 'PUBLIC_LIBRARY') {
    return false
  }
  return size <= HASH_AUTO_MAX_BYTES
}

/**
 * 计算 SHA-256，失败一律返回 null（超时、超限、无 crypto.subtle），
 * 调用方据此降级为「不带 sha256 上传」，不影响正确性。
 */
export async function sha256Of(
  blob: Blob,
  deps: HashDeps = {}
): Promise<string | null> {
  if (blob.size > HASH_HARD_MAX_BYTES) {
    return null
  }

  const digest = deps.digest ?? defaultDigest()
  if (!digest) {
    return null
  }

  const timeoutMs = deps.timeoutMs ?? HASH_TIMEOUT_MS

  try {
    const buffer = await blob.arrayBuffer()
    const result = await Promise.race([
      digest(buffer),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), timeoutMs)
      }),
    ])
    return result ? toHex(result) : null
  } catch {
    return null
  }
}
