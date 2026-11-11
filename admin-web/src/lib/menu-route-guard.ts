import { notFound, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { useMenuStore } from '@/stores/menu-store'
import { canAccessRoute, findProjectedRoute } from './route-resolution'

/**
 * 静态路由占用动态菜单路径时的权限守卫。
 *
 * `/reports/center` 这类路径既是后端菜单的 `routerPath`，又被静态路由承载
 * （否则会被 `/reports/$id` 当作报告编号吞掉）。静态路由不经过动态页出口，
 * 因此在这里复用同一套投影命中 + 权限判定：菜单不存在 → 404，权限不足 → 403。
 */
export function assertMenuRouteAccess(pathname: string): void {
  const projection = useMenuStore.getState().projection
  if (!projection) {
    throw notFound()
  }

  const route = findProjectedRoute(projection.routes, pathname)
  if (!route) {
    throw notFound()
  }

  const auth = useAuthStore.getState()
  if (!canAccessRoute(route, auth.permissions, auth.isSuperAdmin)) {
    throw redirect({ to: '/403' })
  }
}
