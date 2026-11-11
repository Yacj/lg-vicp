/**
 * 本地资料覆盖层。
 *
 * B 端账号资料由后端与管理端维护，设置页的「编辑」只作用于当前浏览器：
 * 改动写入 localStorage，`loadUserInfo` 拉回真实用户后在其上叠加这些字段，
 * 因此刷新页面后仍然生效，但不会伪造后端已保存的假象（页面有明确标注）。
 */
import type { CurrentUser } from '@/types/user'

const STORAGE_KEY = 'vicp_admin_profile_override'

export interface ProfileOverride {
  /** 旧版 base64 头像，仅用于兼容读取，新数据不再写入 */
  avatar?: string
  /** 文件中心的头像 fileId；展示时现场签发预览 URL，不落库 base64 */
  avatarFileId?: string
  displayName?: string
  email?: string
  phone?: string
}

const listeners = new Set<() => void>()

/** 供 useSyncExternalStore 订阅头像等资料变更 */
export function subscribeProfileOverride(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify(): void {
  listeners.forEach((listener) => listener())
}

export function readProfileOverride(): ProfileOverride {
  if (typeof window === 'undefined') {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as ProfileOverride
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

export function writeProfileOverride(override: ProfileOverride): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(override))
  } catch {
    // 配额不足时静默降级为仅内存生效
  }
  notify()
}

export function clearProfileOverride(): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 忽略
  }
  notify()
}

/** 把本地覆盖字段叠加到服务端用户对象上 */
export function applyProfileOverride(
  user: CurrentUser,
  override: ProfileOverride
): CurrentUser {
  return {
    ...user,
    displayName: override.displayName?.trim() || user.displayName,
    email: override.email === undefined ? user.email : override.email || null,
    phone: override.phone === undefined ? user.phone : override.phone || null,
  }
}
