import type { RouterMenuResult } from '@/types/menu'
import { api } from '@/api/http/client'

/**
 * 后端动态菜单。返回菜单树 + 按钮权限码。
 * 403 不触发权限同步重放：菜单本身不允许访问时重放没有意义。
 */
export function fetchDynamicRouters(): Promise<RouterMenuResult> {
  return api.get<RouterMenuResult>('/api/v1/auth/b/getRouters', {
    skipPermissionSync: true,
  })
}
