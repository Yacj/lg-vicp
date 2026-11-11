/**
 * 路由解析。给守卫与菜单页使用，全部是纯函数：
 * 路径规范化、投影路由命中、权限判定、旧链接重定向查询。
 *
 * 只做精确匹配：动态菜单的 routerPath 都是静态字面量，
 * 带参数的详情页走各自的前端静态路由，不参与这里的匹配。
 */
import type { ProjectedRoute } from '@/types/menu'
import { LEGACY_PATH_REDIRECTS, type LegacyRedirect } from './menu-redirects'
import { hasAnyPermission } from './rbac'

/** 去掉查询串、锚点与尾部斜杠，根路径归一为 `/` */
export function normalizePathname(pathname: string): string {
  if (!pathname) {
    return '/'
  }
  const withoutQuery = pathname.split(/[?#]/, 1)[0] || '/'
  const trimmed = withoutQuery.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

export function findProjectedRoute(
  routes: readonly ProjectedRoute[],
  pathname: string
): ProjectedRoute | null {
  const target = normalizePathname(pathname)
  return (
    routes.find((route) => normalizePathname(route.path) === target) ?? null
  )
}

export function canAccessRoute(
  route: Pick<ProjectedRoute, 'meta'>,
  grantedPermissions: Iterable<string>,
  isSuperAdmin = false
): boolean {
  return hasAnyPermission(
    grantedPermissions,
    route.meta.permissions,
    isSuperAdmin
  )
}

export function findLegacyRedirect(pathname: string): LegacyRedirect | null {
  return LEGACY_PATH_REDIRECTS[normalizePathname(pathname)] ?? null
}
