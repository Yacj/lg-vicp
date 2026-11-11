import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { deleteRole, fetchRoles, updateRoleStatus } from '@/api/modules/system-org'
import {
  createRoleSearchQuery,
  dataScopeLabels,
  filterRoles,
  type RoleSearchQuery,
} from '@/lib/system-role'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemRole } from '@/types/system-org'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { RoleFormDialog } from './components/role-form-dialog'
import { RolePermissionDialog } from './components/role-permission-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

type PendingAction =
  | { kind: 'status'; role: SystemRole }
  | { kind: 'delete'; role: SystemRole }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function SystemRolePage() {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<RoleSearchQuery>(createRoleSearchQuery)
  const [applied, setApplied] = useState<RoleSearchQuery>(createRoleSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [formOpen, setFormOpen] = useState(false)
  const [editingRole, setEditingRole] = useState<SystemRole | null>(null)
  const [permissionRole, setPermissionRole] = useState<SystemRole | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const rolesQuery = useQuery({
    queryFn: ({ signal }) => fetchRoles(signal),
    queryKey: ['system-roles-manage'],
    staleTime: 60 * 1000,
  })

  const filtered = useMemo(
    () => filterRoles(rolesQuery.data?.items ?? [], applied),
    [applied, rolesQuery.data]
  )

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['system-roles-manage'] }),
    [queryClient]
  )

  const statusMutation = useMutation({
    mutationFn: ({ role }: { role: SystemRole }) =>
      updateRoleStatus(role.id, !role.enabled),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (role: SystemRole) => deleteRole(role.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const openCreate = useCallback(() => {
    setEditingRole(null)
    setFormOpen(true)
  }, [])

  const openEdit = useCallback((role: SystemRole) => {
    setEditingRole(role)
    setFormOpen(true)
  }, [])

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createRoleSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除角色「${pending.role.name}」吗？删除后该角色的授权将一并失效。`,
        destructive: true,
        title: '删除角色',
      }
    }
    return pending.role.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用角色「${pending.role.name}」吗？停用后不再对已分配用户生效。`,
          destructive: true,
          title: '停用角色',
        }
      : {
          confirmText: '启用',
          desc: `确认启用角色「${pending.role.name}」吗？`,
          destructive: false,
          title: '启用角色',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='角色管理'
        actions={
          <Button onClick={openCreate}>
            <Plus />
            新建角色
          </Button>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='名称、编码或描述'
            value={draft.keyword}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, keyword: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            状态
          </span>
          <Select
            items={[
              { label: '全部状态', value: 'all' },
              { label: '启用', value: 'enabled' },
              { label: '停用', value: 'disabled' },
            ]}
            value={draft.status}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                status: value as RoleSearchQuery['status'],
              }))
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              <SelectItem value='enabled'>启用</SelectItem>
              <SelectItem value='disabled'>停用</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant='outline' onClick={applySearch}>
          查询
        </Button>
        <Button variant='outline' onClick={resetSearch}>
          <RotateCcw />
          重置
        </Button>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>角色名称</TableHead>
              <TableHead className='w-32'>角色编码</TableHead>
              <TableHead className='w-32'>数据范围</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead>描述</TableHead>
              <TableHead className='w-38'>更新时间</TableHead>
              <TableHead className='sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'>
                操作
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rolesQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : rolesQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void rolesQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState variant='empty' colSpan={COLUMN_COUNT} />
            ) : (
              rows.map((role) => (
                <TableRow key={role.id}>
                  <TableCell className='font-medium'>{role.name}</TableCell>
                  <TableCell>
                    <span className='font-mono text-xs text-muted-foreground'>
                      {role.code}
                    </span>
                  </TableCell>
                  <TableCell>{dataScopeLabels[role.dataScope] ?? '—'}</TableCell>
                  <TableCell>
                    <Badge dot variant={role.enabled ? 'success' : 'secondary'}>
                      {role.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className='line-clamp-1 text-sm text-muted-foreground'>
                      {role.description || '—'}
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(role.updatedAt)}
                  </TableCell>
                  <TableCell className='sticky right-0 z-10 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'>
                    <div className='flex items-center gap-3'>
                      <Button
                        variant='link'
                        size='inline'
                        onClick={() => setPermissionRole(role)}
                      >
                        权限
                      </Button>
                      <Button
                        variant='link'
                        size='inline'
                        onClick={() => openEdit(role)}
                      >
                        编辑
                      </Button>
                      <Button
                        variant='link'
                        size='inline'
                        onClick={() => setPending({ kind: 'status', role })}
                      >
                        {role.enabled ? '停用' : '启用'}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={<Button variant='link' size='inline' />}
                        >
                          <MoreHorizontal />
                          <span className='sr-only'>更多操作</span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align='end' className='w-32'>
                          <DropdownMenuItem
                            variant='destructive'
                            onClick={() => setPending({ kind: 'delete', role })}
                          >
                            删除
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          total={filtered.length}
          page={currentPage}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
          className='border-t border-split'
        />
      </PageCard>

      <RoleFormDialog open={formOpen} role={editingRole} onOpenChange={setFormOpen} />

      <RolePermissionDialog
        open={Boolean(permissionRole)}
        role={permissionRole}
        onOpenChange={(open) => !open && setPermissionRole(null)}
      />

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmCopy.title}
        desc={confirmCopy.desc}
        confirmText={confirmCopy.confirmText}
        destructive={confirmCopy.destructive}
        isLoading={actionPending}
        onOpenChange={(open) => !open && !actionPending && setPending(null)}
        handleConfirm={() => {
          if (!pending) {
            return
          }
          if (pending.kind === 'delete') {
            deleteMutation.mutate(pending.role)
            return
          }
          statusMutation.mutate({ role: pending.role })
        }}
      />
    </Page>
  )
}

export default SystemRolePage
