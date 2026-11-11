import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { useMenuStore } from '@/stores/menu-store'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'

/**
 * 登录态与菜单的统一入口。
 *
 * 顺序不能变：先确认有会话 → 再补用户与权限 → 最后拉菜单。
 * 菜单依赖权限，权限依赖 getInfo；任何一步失败都视为会话不可用，清场回登录页。
 */
export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ location }) => {
    const auth = useAuthStore.getState()

    if (!auth.hasSession()) {
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }

    try {
      if (!auth.user) {
        await auth.loadUserInfo()
      }
      const menu = useMenuStore.getState()
      if (menu.status === 'idle') {
        await menu.load()
      }
    } catch {
      useAuthStore.getState().reset()
      useMenuStore.getState().reset()
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }
  },
  component: AuthenticatedLayout,
})
