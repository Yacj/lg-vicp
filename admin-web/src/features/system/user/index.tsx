import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  SystemDepartmentMember,
  SystemUserStatus,
} from '@/types/system-user'
import { Download, Loader2, Plus, RotateCcw, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { fetchDepartmentTree } from '@/api/modules/system-org'
import {
  deleteUser,
  exportUsersCsv,
  fetchUsers,
  restoreUser,
  updateUserStatus,
} from '@/api/modules/users'
import { downloadBlob } from '@/lib/csv'
import { cn } from '@/lib/utils'
import { flattenDepartmentOptions } from '@/lib/system-org'
import {
  USER_DISABLE_HINT,
  createUserSearchQuery,
  toSystemUserQuery,
  type UserSearchQuery,
} from '@/lib/system-user'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageToolbar } from '@/components/layout/page'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DepartmentTree } from './components/department-tree'
import { UserStatsPanel } from './components/user-stats-panel'
import { createUserColumns } from './components/user-columns'
import { UserDetailSheet } from './components/user-detail-sheet'
import { UserFormDialog } from './components/user-form-dialog'
import { UserImportDialog } from './components/user-import-dialog'
import { UserResetPasswordDialog } from './components/user-reset-password-dialog'
import { UserRoleDialog } from './components/user-role-dialog'

const PAGE_SIZE = 20

type PendingAction =
  | { kind: 'status'; user: SystemDepartmentMember }
  | { kind: 'delete'; user: SystemDepartmentMember }
  | { kind: 'restore'; user: SystemDepartmentMember }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function SystemUserPage() {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<UserSearchQuery>(createUserSearchQuery)
  const [applied, setApplied] = useState<UserSearchQuery>(createUserSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [formOpen, setFormOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<SystemDepartmentMember | null>(
    null
  )
  const [detailUser, setDetailUser] = useState<SystemDepartmentMember | null>(
    null
  )
  const [resetUser, setResetUser] = useState<SystemDepartmentMember | null>(
    null
  )
  const [roleUser, setRoleUser] = useState<SystemDepartmentMember | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [exporting, setExporting] = useState(false)

  const params = useMemo(
    () => toSystemUserQuery(applied, page, pageSize),
    [applied, page, pageSize]
  )

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchUsers(params, signal),
    queryKey: ['system-users', params],
  })

  const departmentQuery = useQuery({
    queryFn: ({ signal }) => fetchDepartmentTree(signal),
    queryKey: ['system-department-tree'],
    staleTime: 5 * 60 * 1000,
  })

  const departmentOptions = useMemo(
    () => flattenDepartmentOptions(departmentQuery.data?.items ?? []),
    [departmentQuery.data]
  )

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['system-users'] }),
    [queryClient]
  )

  const statusMutation = useMutation({
    mutationFn: ({
      user,
      status,
    }: {
      user: SystemDepartmentMember
      status: SystemUserStatus
    }) => updateUserStatus(user.id, status),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (user: SystemDepartmentMember) => deleteUser(user.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const restoreMutation = useMutation({
    mutationFn: (user: SystemDepartmentMember) => restoreUser(user.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const openCreate = useCallback(() => {
    setEditingUser(null)
    setFormOpen(true)
  }, [])

  const openEdit = useCallback((user: SystemDepartmentMember) => {
    setEditingUser(user)
    setFormOpen(true)
  }, [])

  const columns = useMemo(
    () =>
      createUserColumns({
        onDelete: (user) => setPending({ kind: 'delete', user }),
        onDetail: setDetailUser,
        onEdit: openEdit,
        onAssignRole: setRoleUser,
        onResetPassword: setResetUser,
        onRestore: (user) => setPending({ kind: 'restore', user }),
        onToggleStatus: (user) => setPending({ kind: 'status', user }),
      }),
    [openEdit]
  )

  const table = useReactTable({
    columns,
    data: rows,
    getCoreRowModel: getCoreRowModel(),
  })

  const handleDepartmentChange = (id: string) => {
    setDraft((prev) => ({ ...prev, departmentId: id }))
    setApplied((prev) => ({ ...prev, departmentId: id }))
    setPage(1)
  }

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createUserSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      downloadBlob(await exportUsersCsv(), '用户列表.csv')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  const confirmCopy = (() => {
    if (!pending) {
      return { title: '', desc: '', confirmText: '', destructive: false }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除账号「${pending.user.displayName}」吗？删除后该用户将无法登录管理后台和客户端。`,
        destructive: true,
        title: '删除账号',
      }
    }
    if (pending.kind === 'restore') {
      return {
        confirmText: '恢复',
        desc: `确认恢复账号「${pending.user.displayName}」吗？恢复后账号状态将回到正常。`,
        destructive: false,
        title: '恢复账号',
      }
    }
    const nextStatus = pending.user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE'
    return nextStatus === 'ACTIVE'
      ? {
          confirmText: '启用',
          desc: `确认启用账号「${pending.user.displayName}」吗？`,
          destructive: false,
          title: '启用账号',
        }
      : {
          confirmText: '禁用',
          desc: `确认禁用账号「${pending.user.displayName}」吗？${USER_DISABLE_HINT}`,
          destructive: true,
          title: '禁用账号',
        }
  })()

  const actionPending =
    statusMutation.isPending ||
    deleteMutation.isPending ||
    restoreMutation.isPending

  return (
    <Page>
      <UserStatsPanel />
      <div className='flex min-h-0 flex-1 items-start gap-4'>
        <aside className='sticky top-0 hidden w-56 shrink-0 rounded-lg border bg-card p-2 lg:block'>
          <DepartmentTree
            value={applied.departmentId}
            onChange={handleDepartmentChange}
          />
        </aside>

        <div className='flex min-w-0 flex-1 flex-col gap-4'>
          <PageCard className='flex flex-wrap items-end gap-3 p-4'>
            <div className='grid gap-1.5'>
              <Label htmlFor='user-keyword' className='text-sm leading-5'>
                关键词
              </Label>
              <Input
                id='user-keyword'
                className='w-56'
                placeholder='账号或姓名'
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
            <div className='grid gap-1.5 lg:hidden'>
              <span className='text-xs text-muted-foreground'>部门</span>
              <Select
                items={[
                  { label: '全部部门', value: 'all' },
                  ...departmentOptions.map((option) => ({
                    label: option.label,
                    value: option.id,
                  })),
                ]}
                value={draft.departmentId || 'all'}
                onValueChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    departmentId: value == null || value === 'all' ? '' : value,
                  }))
                }
              >
                <SelectTrigger className='w-44'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>全部部门</SelectItem>
                  {departmentOptions.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-1.5'>
              <span className='text-sm leading-5 font-medium text-foreground'>状态</span>
              <Select
                items={[
                  { label: '全部状态', value: 'all' },
                  { label: '正常', value: 'ACTIVE' },
                  { label: '禁用', value: 'DISABLED' },
                ]}
                value={draft.status}
                onValueChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    status: value as UserSearchQuery['status'],
                  }))
                }
              >
                <SelectTrigger className='w-32'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>全部状态</SelectItem>
                  <SelectItem value='ACTIVE'>正常</SelectItem>
                  <SelectItem value='DISABLED'>禁用</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-1.5'>
              <span className='text-sm leading-5 font-medium text-foreground'>访问端</span>
              <Select
                items={[
                  { label: '全部', value: 'all' },
                  { label: '管理后台', value: 'ADMIN' },
                  { label: '客户端', value: 'CLIENT' },
                ]}
                value={draft.accessApp}
                onValueChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    accessApp: value as UserSearchQuery['accessApp'],
                  }))
                }
              >
                <SelectTrigger className='w-32'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>全部</SelectItem>
                  <SelectItem value='ADMIN'>管理后台</SelectItem>
                  <SelectItem value='CLIENT'>客户端</SelectItem>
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

          <PageCard className='flex flex-col gap-4 p-4'>
            <PageToolbar>
              <Button
                variant='outline'
                disabled={exporting}
                onClick={() => void handleExport()}
              >
                {exporting ? <Loader2 className='animate-spin' /> : <Download />}
                导出
              </Button>
              <Button variant='outline' onClick={() => setImportOpen(true)}>
                <Upload />
                导入
              </Button>
              <Button onClick={openCreate}>
                <Plus />
                新建用户
              </Button>
            </PageToolbar>
            <Table
              fixed
              className='min-w-4xl'
              containerClassName='max-h-(--table-max-height) overflow-y-auto'
            >
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead
                      key={header.id}
                      className={cn(
                        header.column.columnDef.meta?.className,
                        header.column.columnDef.meta?.thClassName
                      )}
                    >
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {listQuery.isPending ? (
                  <DataTableSkeleton columnCount={columns.length} rows={6} />
                ) : listQuery.isError ? (
                  <DataTableState
                    variant='error'
                    colSpan={columns.length}
                    onRetry={() => void listQuery.refetch()}
                  />
                ) : table.getRowModel().rows.length === 0 ? (
                  <DataTableState variant='empty' colSpan={columns.length} />
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <TableRow key={row.id}>
                      {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            cell.column.columnDef.meta?.className,
                            cell.column.columnDef.meta?.tdClassName
                          )}
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <DataTablePagination
              total={total}
              page={page}
              pageSize={pageSize}
              isFetching={listQuery.isFetching}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next)
                setPage(1)
              }}
              className='border-t border-split'
            />
          </PageCard>
        </div>
      </div>

      <UserFormDialog
        open={formOpen}
        user={editingUser}
        onOpenChange={setFormOpen}
      />

      <UserDetailSheet
        open={Boolean(detailUser)}
        user={detailUser}
        onOpenChange={(open) => !open && setDetailUser(null)}
      />

      <UserResetPasswordDialog
        open={Boolean(resetUser)}
        user={resetUser}
        onOpenChange={(open) => !open && setResetUser(null)}
      />

      <UserRoleDialog
        open={Boolean(roleUser)}
        user={roleUser}
        onOpenChange={(open) => !open && setRoleUser(null)}
      />

      <UserImportDialog open={importOpen} onOpenChange={setImportOpen} />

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
            deleteMutation.mutate(pending.user)
            return
          }
          if (pending.kind === 'restore') {
            restoreMutation.mutate(pending.user)
            return
          }
          statusMutation.mutate({
            status: pending.user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
            user: pending.user,
          })
        }}
      />
    </Page>
  )
}

export default SystemUserPage
