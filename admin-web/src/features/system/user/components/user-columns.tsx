import { format } from 'date-fns'
import type { ColumnDef } from '@tanstack/react-table'
import type { SystemDepartmentMember } from '@/types/system-user'
import { MoreHorizontal } from 'lucide-react'
import {
  canEditManagedUserProfile,
  canResetPassword,
  hasAdminAccess,
  resolveUserAccessTags,
  userStatusLabels,
} from '@/lib/system-user'
import { cn } from '@/lib/utils'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/** 操作列直接展示的文字按钮上限；超出才收进「更多」 */
const MAX_INLINE_ACTIONS = 3

/** 操作列右侧固定：表头与单元格分别补偿背景，横向滚动时不失联 */
const ACTION_TH =
  'sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-44 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover group-data-[state=selected]/row:bg-table-row-selected'

export interface UserRowActions {
  onAssignRole: (user: SystemDepartmentMember) => void
  onDelete: (user: SystemDepartmentMember) => void
  onDetail: (user: SystemDepartmentMember) => void
  onEdit: (user: SystemDepartmentMember) => void
  onResetPassword: (user: SystemDepartmentMember) => void
  onRestore: (user: SystemDepartmentMember) => void
  onToggleStatus: (user: SystemDepartmentMember) => void
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function createUserColumns(
  actions: UserRowActions
): ColumnDef<SystemDepartmentMember>[] {
  return [
    {
      accessorKey: 'displayName',
      cell: ({ row }) => (
        <div className='flex min-w-0 items-center gap-2.5'>
          <Avatar className='size-8 shrink-0'>
            {row.original.avatarUrl ? (
              <AvatarImage
                src={row.original.avatarUrl}
                alt={row.original.displayName}
              />
            ) : null}
            <AvatarFallback className='bg-muted text-xs font-medium text-muted-foreground'>
              {row.original.displayName.slice(0, 1) || '·'}
            </AvatarFallback>
          </Avatar>
          <div className='min-w-0'>
            <div className='truncate font-medium'>{row.original.displayName}</div>
            <div className='truncate text-xs text-muted-foreground'>
              {row.original.loginIdentifier ?? '—'}
            </div>
          </div>
        </div>
      ),
      header: '用户',
    },
    {
      id: 'businessIdentity',
      cell: ({ row }) => {
        const identity = row.original.businessIdentity === 'DESIGNER' ? '设计师' : row.original.businessIdentity === 'GENERAL' ? '普通用户' : '—'
        return (
          <div className='min-w-0'>
            <div>{identity}</div>
            <div className='truncate text-xs text-muted-foreground'>{row.original.companyName || '—'}</div>
          </div>
        )
      },
      header: '业务身份',
    },
    {
      accessorKey: 'phone',
      cell: ({ row }) => row.original.phone ?? '—',
      header: '手机号',
      meta: { className: 'w-30' },
    },
    {
      cell: ({ row }) => {
        const tags = resolveUserAccessTags(row.original)
        if (tags.length === 0) {
          return '—'
        }
        return (
          <div className='flex flex-nowrap gap-1'>
            {tags.map((tag) => (
              <Badge
                key={tag.app}
                variant={tag.app === 'ADMIN' ? 'default' : 'secondary'}
              >
                {tag.label}
              </Badge>
            ))}
          </div>
        )
      },
      header: '访问权限',
      id: 'access',
      meta: { className: 'w-40' },
    },
    {
      cell: ({ row }) => {
        if (row.original.deletedAt) {
          return <Badge variant='destructive-soft'>已删除</Badge>
        }
        return (
          <Badge
            dot
            variant={row.original.status === 'ACTIVE' ? 'success' : 'warning'}
          >
            {userStatusLabels[row.original.status]}
          </Badge>
        )
      },
      header: '状态',
      id: 'status',
      meta: { className: 'w-22' },
    },
    {
      accessorKey: 'createdAt',
      cell: ({ row }) => (
        <span className='text-sm text-muted-foreground'>
          {formatDateTime(row.original.createdAt)}
        </span>
      ),
      header: '创建时间',
      meta: { className: 'w-38' },
    },
    {
      cell: ({ row }) => {
        const user = row.original
        const deleted = Boolean(user.deletedAt)

        // 常用操作直接展示文字，仅当条目过多时才收进「更多」
        const inline = [
          { label: '查看', onSelect: () => actions.onDetail(user) },
          ...(deleted || !canEditManagedUserProfile(user)
            ? []
            : [{ label: '编辑', onSelect: () => actions.onEdit(user) }]),
          ...(deleted
            ? []
            : [
                {
                  label: user.status === 'ACTIVE' ? '禁用' : '启用',
                  onSelect: () => actions.onToggleStatus(user),
                },
              ]),
          ...(deleted || !canResetPassword(user)
            ? []
            : [
                {
                  label: '重置密码',
                  onSelect: () => actions.onResetPassword(user),
                },
              ]),
          ...(deleted || !canEditManagedUserProfile(user)
            ? []
            : [
                {
                  label: '分配角色',
                  onSelect: () => actions.onAssignRole(user),
                },
              ]),
          {
            destructive: true,
            label: deleted ? '恢复' : '删除',
            onSelect: () =>
              deleted ? actions.onRestore(user) : actions.onDelete(user),
          },
        ]
        const visible =
          inline.length > MAX_INLINE_ACTIONS
            ? inline.slice(0, MAX_INLINE_ACTIONS)
            : inline
        const overflow = inline.slice(visible.length)

        return (
          <div className='flex items-center gap-3'>
            {visible.map((action) => (
              <Button
                key={action.label}
                variant='link'
                size='inline'
                className={cn(
                  'destructive' in action &&
                    action.destructive &&
                    'text-destructive hover:text-destructive/80'
                )}
                onClick={action.onSelect}
              >
                {action.label}
              </Button>
            ))}
            {overflow.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant='link' size='inline' />}
                >
                  <MoreHorizontal />
                  <span className='sr-only'>更多操作</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='w-32'>
                  {overflow.map((action) => (
                    <DropdownMenuItem
                      key={action.label}
                      onClick={action.onSelect}
                    >
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )
      },
      header: '操作',
      id: 'actions',
      meta: { thClassName: ACTION_TH, tdClassName: ACTION_TD },
    },
  ]
}

/** 行内是否展示「编辑」入口，供页面计算权限时复用 */
export function canEditUser(user: SystemDepartmentMember): boolean {
  return hasAdminAccess(user) && !user.deletedAt
}
