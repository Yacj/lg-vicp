import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { useMenuStore } from '@/stores/menu-store'
import { canAccessRoute, findProjectedRoute } from '@/lib/route-resolution'
import { MenuPage } from '@/features/menu-page'

/**
 * 动态菜单页面出口。
 *
 * 路由表来自后端菜单投影；权限不足跳 403，路径不存在或组件未登记则 404。
 */
export const Route = createFileRoute('/_authenticated/$')({
  beforeLoad: ({ location }) => {
    const projection = useMenuStore.getState().projection
    if (!projection) {
      throw notFound()
    }

    const route = findProjectedRoute(projection.routes, location.pathname)
    if (!route) {
      throw notFound()
    }

    const auth = useAuthStore.getState()
    if (!canAccessRoute(route, auth.permissions, auth.isSuperAdmin)) {
      throw redirect({ to: '/403' })
    }
  },
  component: MenuPage,
})
