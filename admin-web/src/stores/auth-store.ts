/**
 * 认证状态。替代模板里的假登录（cookie 存一个常量字符串），改为真实 B 端会话：
 *
 * - 会话持久化在 `vicp_admin_auth_session`，与应用重启、刷新、多标签页共享；
 * - 登录成功后立即拉 `getInfo` 补齐用户、权限、角色与数据范围；
 * - 请求层的 401 单飞刷新通过 `configureHttpSession` 回流到这里，刷新失败清场。
 *
 * 注意：这里不存服务端业务数据，只存身份与授权结果。
 */
import {
  B_ADMIN_CLIENT,
  type LoginCredentials,
  type StoredAuthSession,
} from '@/types/auth'
import { HttpRequestError } from '@/types/error'
import type { CurrentUser, UserDataScope, UserDepartment } from '@/types/user'
import { create } from 'zustand'
import { configureHttpSession } from '@/api/http/client'
import {
  fetchCurrentUserInfo,
  loginBAdmin,
  logoutBAdmin,
} from '@/api/modules/auth'
import {
  canEnterBAdmin,
  clearAuthSession,
  readAuthSession,
  writeAuthSession,
} from '@/lib/auth-session'
import { hasAllPermissions, hasAnyPermission as rbacHasAny } from '@/lib/rbac'
import {
  applyProfileOverride,
  readProfileOverride,
  writeProfileOverride,
  type ProfileOverride,
} from '@/lib/local-profile'

export type AuthStatus = 'anonymous' | 'authenticated' | 'restoring'

interface AuthState {
  status: AuthStatus
  session: StoredAuthSession | null
  user: CurrentUser | null
  departments: UserDepartment[]
  permissions: string[]
  roles: string[]
  dataScopes: UserDataScope[]
  isSuperAdmin: boolean
  hasSession: () => boolean
  hasAllPermissions: (required: readonly string[]) => boolean
  hasAnyPermission: (required: readonly string[]) => boolean
  loadUserInfo: () => Promise<void>
  /** 仅当前浏览器生效的资料覆盖（不写后端） */
  updateLocalProfile: (patch: ProfileOverride) => void
  login: (credentials: LoginCredentials) => Promise<void>
  logout: () => Promise<void>
  reset: () => void
}

const initialSession = readAuthSession()

export const useAuthStore = create<AuthState>()((set, get) => ({
  dataScopes: [],
  departments: [],
  isSuperAdmin: false,
  permissions: [],
  roles: [],
  session: initialSession,
  status: initialSession ? 'restoring' : 'anonymous',
  user: null,

  hasSession: () =>
    Boolean(get().session?.accessToken && get().session?.refreshToken),

  hasAllPermissions: (required) =>
    hasAllPermissions(get().permissions, required, get().isSuperAdmin),

  hasAnyPermission: (required) =>
    rbacHasAny(get().permissions, required, get().isSuperAdmin),

  loadUserInfo: async () => {
    const info = await fetchCurrentUserInfo()
    set({
      dataScopes: info.dataScopes ?? [],
      departments: info.departments ?? [],
      isSuperAdmin: info.user.role === 'SUPER_ADMIN',
      permissions: info.permissions ?? [],
      roles: info.roles ?? [],
      status: 'authenticated',
      user: applyProfileOverride(info.user, readProfileOverride()),
    })
  },

  updateLocalProfile: (patch) => {
    const next = { ...readProfileOverride(), ...patch }
    writeProfileOverride(next)
    const current = get().user
    if (current) {
      set({ user: applyProfileOverride(current, next) })
    }
  },

  login: async (credentials) => {
    const result = await loginBAdmin(credentials)
    if (!canEnterBAdmin(result.user)) {
      throw new HttpRequestError('仅超级管理员可进入 B 端管理后台', {
        status: 403,
      })
    }

    const session: StoredAuthSession = {
      accessToken: result.accessToken,
      clientType: B_ADMIN_CLIENT,
      refreshToken: result.refreshToken,
      refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    }
    writeAuthSession(session)
    set({ session })
    await get().loadUserInfo()
  },

  logout: async () => {
    const refreshToken = get().session?.refreshToken ?? ''
    try {
      if (refreshToken) {
        await logoutBAdmin(refreshToken)
      }
    } catch {
      // 退出接口失败不阻塞用户，本地会话照常清理
    } finally {
      get().reset()
    }
  },

  reset: () => {
    clearAuthSession()
    set({
      dataScopes: [],
      departments: [],
      isSuperAdmin: false,
      permissions: [],
      roles: [],
      session: null,
      status: 'anonymous',
      user: null,
    })
  },
}))

configureHttpSession({
  getAccessToken: () => useAuthStore.getState().session?.accessToken ?? '',
  getRefreshToken: () => useAuthStore.getState().session?.refreshToken ?? '',
  onPermissionDenied: () => useAuthStore.getState().loadUserInfo(),
  onSessionExpired: () => {
    useAuthStore.getState().reset()
  },
  replaceSession: (session) => {
    useAuthStore.setState({ session, status: 'authenticated' })
  },
})
