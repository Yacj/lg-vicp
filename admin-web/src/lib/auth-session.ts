/**
 * 会话持久化。键名与旧 B 端一致（`vicp_admin_auth_session`），
 * 便于并行期共用同一份登录态；读取时校验结构与刷新令牌有效期，
 * 任何异常一律清空，绝不把坏数据带进请求层。
 *
 * 存储通过参数注入，默认取 `localStorage`：无浏览器环境（SSR / 单测）
 * 读取返回 null、写入静默忽略，不会抛异常。
 */
import {
  B_ADMIN_CLIENT,
  type AuthPrincipal,
  type StoredAuthSession,
} from '@/types/auth'

export const AUTH_SESSION_KEY = 'vicp_admin_auth_session'

export interface SessionStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

/** B 端准入：必须是 B_ADMIN 客户端且为超级管理员 */
export function canEnterBAdmin(
  user: Pick<AuthPrincipal, 'clientType' | 'role'>
): boolean {
  return user.clientType === B_ADMIN_CLIENT && user.role === 'SUPER_ADMIN'
}

function resolveStorage(storage?: SessionStorage): SessionStorage | null {
  if (storage) {
    return storage
  }
  return typeof localStorage === 'undefined' ? null : localStorage
}

function isStoredAuthSession(value: unknown): value is StoredAuthSession {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const session = value as Partial<StoredAuthSession>
  return (
    session.clientType === B_ADMIN_CLIENT &&
    typeof session.accessToken === 'string' &&
    session.accessToken.length > 0 &&
    typeof session.refreshToken === 'string' &&
    session.refreshToken.length > 0 &&
    typeof session.refreshTokenExpiresAt === 'string'
  )
}

export function clearAuthSession(storage?: SessionStorage): void {
  resolveStorage(storage)?.removeItem(AUTH_SESSION_KEY)
}

export function readAuthSession(
  storage?: SessionStorage
): StoredAuthSession | null {
  const target = resolveStorage(storage)
  if (!target) {
    return null
  }

  try {
    const raw = target.getItem(AUTH_SESSION_KEY)
    if (!raw) {
      return null
    }

    const session: unknown = JSON.parse(raw)
    if (!isStoredAuthSession(session)) {
      target.removeItem(AUTH_SESSION_KEY)
      return null
    }

    const expiresAt = Date.parse(session.refreshTokenExpiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      target.removeItem(AUTH_SESSION_KEY)
      return null
    }

    return session
  } catch {
    target.removeItem(AUTH_SESSION_KEY)
    return null
  }
}

export function writeAuthSession(
  session: StoredAuthSession,
  storage?: SessionStorage
): void {
  resolveStorage(storage)?.setItem(AUTH_SESSION_KEY, JSON.stringify(session))
}
