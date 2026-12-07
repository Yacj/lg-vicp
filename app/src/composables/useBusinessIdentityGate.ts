import type { ClientUser } from '@/api/types'
import { useAuthStore } from '@/store/auth'
import { sanitizeRedirect } from '@/utils/authRedirect'

/** 未绑定业务身份的登录用户必须先完成身份绑定，绑定后不可修改。 */
export function needsBusinessIdentity(user?: ClientUser | null) {
  return !user?.businessIdentity
}

/** @wot-ui/router 的 named 导航会忽略 query，需要把 redirect 放进 params。 */
export function buildIdentityBindLocation(redirect?: string) {
  const value = sanitizeRedirect(redirect || '')
  if (!value) {
    return { name: 'identity-bind' }
  }
  return { name: 'identity-bind', params: { redirect: value } }
}

export function useBusinessIdentityGate() {
  const router = useRouter()
  const authStore = useAuthStore()

  /**
   * 已登录但身份为空时跳转到绑定页。
   * 返回 true 表示无需拦截（未登录或已绑定）。
   */
  async function ensureBusinessIdentity(redirect?: string) {
    if (!authStore.isAuthenticated) {
      return true
    }
    if (!needsBusinessIdentity(authStore.user)) {
      return true
    }
    try {
      await router.replace(buildIdentityBindLocation(redirect))
    }
    catch {
      // 跳转失败不阻断登录主流程，用户下次进入个人中心时仍会被引导。
    }
    return false
  }

  return {
    ensureBusinessIdentity,
  }
}
