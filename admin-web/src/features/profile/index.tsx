import { useAuthStore } from '@/stores/auth-store'
import { accountRoleLabels, userStatusLabels } from '@/lib/system-user'
import { dataScopeLabels } from '@/lib/system-role'
import { Badge } from '@/components/ui/badge'
import { Page, PageCard, PageHeader } from '@/components/layout/page'

function InfoItem({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}) {
  return (
    <div className='grid gap-1'>
      <dt className='text-xs leading-5 text-muted-foreground'>{label}</dt>
      <dd className='text-sm leading-5 text-foreground'>{value || '—'}</dd>
    </div>
  )
}

/**
 * 个人中心：只读展示当前登录账号的身份、部门与访问范围。
 * 数据全部来自 `getInfo` 的授权结果，不编造接口，也不提供假保存。
 */
export function ProfilePage() {
  const user = useAuthStore((state) => state.user)
  const departments = useAuthStore((state) => state.departments)
  const roles = useAuthStore((state) => state.roles)
  const dataScopes = useAuthStore((state) => state.dataScopes)
  const permissions = useAuthStore((state) => state.permissions)
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin)

  const displayName = user?.displayName ?? ''
  const initial = displayName.slice(0, 1) || '·'
  const primaryDepartment =
    departments.find((item) => item.isPrimary) ?? departments[0]

  return (
    <Page>
      <PageHeader
        title='个人中心'
      />

      <div className='grid items-start gap-4 lg:grid-cols-3'>
        <PageCard className='flex flex-col items-center gap-3 p-6 text-center lg:col-span-1'>
          <span className='grid size-16 place-items-center rounded-full bg-primary/10 text-2xl font-semibold text-primary'>
            {initial}
          </span>
          <div className='grid gap-1'>
            <span className='text-lg leading-7 font-semibold text-foreground'>
              {displayName || '—'}
            </span>
            <span className='text-sm leading-5 text-muted-foreground'>
              {user ? (accountRoleLabels[user.role] ?? user.role) : '—'}
            </span>
          </div>
          <div className='flex flex-wrap items-center justify-center gap-2'>
            {user ? (
              <Badge dot variant='success'>
                {userStatusLabels[user.status]}
              </Badge>
            ) : null}
            <Badge variant='secondary'>管理后台</Badge>
          </div>
        </PageCard>

        <PageCard className='p-6 lg:col-span-2'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            基本信息
          </h2>
          <dl className='mt-4 grid gap-4 sm:grid-cols-2'>
            <InfoItem label='手机号' value={user?.phone} />
            <InfoItem label='邮箱' value={user?.email} />
            <InfoItem
              label='账号类型'
              value={user ? (accountRoleLabels[user.role] ?? user.role) : ''}
            />
            <InfoItem
              label='所属部门'
              value={primaryDepartment?.name ?? '未分配部门'}
            />
            <InfoItem
              label='账号状态'
              value={user ? userStatusLabels[user.status] : ''}
            />
            <InfoItem
              label='登录端'
              value={user?.clientType === 'B_ADMIN' ? '管理后台' : '客户端'}
            />
          </dl>
        </PageCard>

        <PageCard className='p-6 lg:col-span-3'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            访问范围
          </h2>
          <dl className='mt-4 grid gap-4 sm:grid-cols-3'>
            <InfoItem
              label='角色'
              value={
                roles.length > 0 ? (
                  <span className='flex flex-wrap gap-1.5'>
                    {roles.map((role) => (
                      <Badge key={role} variant='secondary'>
                        {role}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  '未分配角色'
                )
              }
            />
            <InfoItem
              label='数据范围'
              value={
                dataScopes.length > 0 ? (
                  <span className='flex flex-wrap gap-1.5'>
                    {dataScopes.map((item) => (
                      <Badge key={`${item.roleCode}-${item.dataScope}`} variant='outline'>
                        {dataScopeLabels[item.dataScope] ?? item.dataScope}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  '—'
                )
              }
            />
            <InfoItem
              label='权限点'
              value={
                isSuperAdmin
                  ? '超级管理员（全部权限）'
                  : `${permissions.length} 项`
              }
            />
          </dl>
        </PageCard>
      </div>
    </Page>
  )
}
