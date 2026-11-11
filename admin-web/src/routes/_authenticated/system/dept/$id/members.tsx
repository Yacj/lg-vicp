import { createFileRoute } from '@tanstack/react-router'
import { DeptMembersRoute } from '@/features/system/dept/dept-members-route'

/**
 * 部门成员：种子未收录此菜单，作为 `/system/dept` 的隐藏详情路由，
 * 部门名通过 `?name=` 带入，返回时回部门列表。
 */
export const Route = createFileRoute('/_authenticated/system/dept/$id/members')({
  component: DeptMembersRoute,
  validateSearch: (search: Record<string, unknown>) => ({
    name: typeof search.name === 'string' ? search.name : undefined,
  }),
})
