import { describe, expect, it, vi } from 'vitest'
import {
  HASH_AUTO_MAX_BYTES,
  HASH_HARD_MAX_BYTES,
  sha256Of,
  shouldHash,
} from './hash'

function blobOf(size: number): Blob {
  return new Blob([new Uint8Array(size)])
}

const HEX_64 = 'ab'.repeat(32)

describe('shouldHash', () => {
  it('never 模式从不计算', () => {
    expect(shouldHash(1024, 'GENERAL', 'never')).toBe(false)
  })

  it('auto 模式只在小文件、且该用途参与去重时计算', () => {
    expect(shouldHash(HASH_AUTO_MAX_BYTES, 'GENERAL', 'auto')).toBe(true)
    expect(shouldHash(HASH_AUTO_MAX_BYTES + 1, 'GENERAL', 'auto')).toBe(false)
    expect(shouldHash(1024, 'PUBLIC_LIBRARY', 'auto')).toBe(false)
  })

  it('always 也受硬上限保护', () => {
    expect(shouldHash(HASH_HARD_MAX_BYTES, 'GENERAL', 'always')).toBe(true)
    expect(shouldHash(HASH_HARD_MAX_BYTES + 1, 'GENERAL', 'always')).toBe(false)
  })
})

describe('sha256Of', () => {
  it('返回 64 位小写 hex', async () => {
    const digest = vi.fn(async () => new Uint8Array(32).fill(0xab).buffer)
    const result = await sha256Of(blobOf(16), { digest })
    expect(result).toBe(HEX_64)
    expect(digest).toHaveBeenCalledTimes(1)
  })

  it('超过硬上限时不调用 digest', async () => {
    const digest = vi.fn(async () => new ArrayBuffer(32))
    const result = await sha256Of(blobOf(HASH_HARD_MAX_BYTES + 1), { digest })
    expect(result).toBeNull()
    expect(digest).not.toHaveBeenCalled()
  })

  it('缺少 crypto.subtle 时降级为 null', async () => {
    const original = globalThis.crypto
    vi.stubGlobal('crypto', {})
    try {
      expect(await sha256Of(blobOf(16))).toBeNull()
    } finally {
      vi.stubGlobal('crypto', original)
    }
  })

  it('digest 超时时返回 null', async () => {
    const digest = () => new Promise<ArrayBuffer>(() => undefined)
    const result = await sha256Of(blobOf(16), { digest, timeoutMs: 10 })
    expect(result).toBeNull()
  })

  it('digest 抛错时返回 null', async () => {
    const digest = async (): Promise<ArrayBuffer> => {
      throw new Error('boom')
    }
    expect(await sha256Of(blobOf(16), { digest })).toBeNull()
  })
})
