/** 角色展示规则：数据范围字典与列表筛选，纯函数 */
import type { SystemDataScope, SystemRole } from '@/types/system-org'

export const dataScopeLabels: Record<SystemDataScope, string> = {
  ALL: '全部数据',
  CUSTOM: '自定义部门',
  DEPT: '本部门',
  DEPT_AND_CHILDREN: '本部门及以下',
  PROJECT_OWNER: '本人创建',
  SELF: '仅本人',
}

export const dataScopeOptions = (
  Object.keys(dataScopeLabels) as SystemDataScope[]
).map((value) => ({ label: dataScopeLabels[value], value }))

export type RoleStatusFilter = 'all' | 'enabled' | 'disabled'

export interface RoleSearchQuery {
  keyword: string
  status: RoleStatusFilter
}

export function createRoleSearchQuery(): RoleSearchQuery {
  return { keyword: '', status: 'all' }
}

/** 角色接口不分页，筛选与分页都在前端完成 */
export function filterRoles(
  roles: readonly SystemRole[],
  query: RoleSearchQuery
): SystemRole[] {
  const keyword = query.keyword.trim().toLocaleLowerCase()
  return roles.filter((role) => {
    const matchesKeyword =
      !keyword ||
      [role.name, role.code, role.description ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(keyword)
      )
    const matchesStatus =
      query.status === 'all' ||
      (query.status === 'enabled' ? role.enabled : !role.enabled)
    return matchesKeyword && matchesStatus
  })
}
