import { useParams, useSearch } from '@tanstack/react-router'
import { SystemDeptMembersPage } from './members'

/** 路由适配层：从静态隐藏路由取部门 id 与名称 */
export function DeptMembersRoute() {
  const { id } = useParams({ from: '/_authenticated/system/dept/$id/members' })
  const { name } = useSearch({
    from: '/_authenticated/system/dept/$id/members',
  })

  return <SystemDeptMembersPage departmentId={id} departmentName={name} />
}
