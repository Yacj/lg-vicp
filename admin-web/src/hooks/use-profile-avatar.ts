import { useEffect, useState, useSyncExternalStore } from 'react'
import { fetchFilePreview } from '@/api/modules/files'
import {
  readProfileOverride,
  subscribeProfileOverride,
} from '@/lib/local-profile'

interface CachedPreview {
  url: string
  expiresAt: number
}

const previewCache = new Map<string, CachedPreview>()

function readAvatarFileId(): string | null {
  return readProfileOverride().avatarFileId ?? null
}

async function resolveAvatarUrl(fileId: string): Promise<string | null> {
  const cached = previewCache.get(fileId)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url
  }

  try {
    const result = await fetchFilePreview(fileId)
    if (result.mode !== 'INLINE' || !result.url) {
      return null
    }
    const ttl = (result.expiresIn ?? 300) * 1000
    previewCache.set(fileId, {
      expiresAt: Date.now() + Math.max(ttl - 60_000, 10_000),
      url: result.url,
    })
    return result.url
  } catch {
    return null
  }
}

/**
 * 头像来源：优先用 fileId 现场签发 INLINE URL（签名 900s 过期，缓存到过期前 60s），
 * 兼容旧版 base64；文件被删或签发失败时静默回退，不打断页面。
 */
export function useProfileAvatar(): {
  fileId: string | null
  url: string | null
} {
  const fileId = useSyncExternalStore(
    subscribeProfileOverride,
    readAvatarFileId,
    () => null
  )
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!fileId) {
      return
    }
    let cancelled = false
    void resolveAvatarUrl(fileId).then((url) => {
      if (!cancelled) {
        setRemoteUrl(url)
      }
    })
    return () => {
      cancelled = true
    }
  }, [fileId])

  // 没有 fileId 时回退到旧数据里的 base64 头像
  const legacyUrl = fileId ? null : (readProfileOverride().avatar ?? null)

  return { fileId, url: fileId ? remoteUrl : legacyUrl }
}
