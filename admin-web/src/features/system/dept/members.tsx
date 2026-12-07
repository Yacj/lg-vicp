import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchDepartmentMembers,
  removeDepartmentMember,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { DepartmentMemberItem } from '@/types/system-org'
import type { SystemUserStatus } from '@/types/system-user'
import { resolveAccountTypeLabel, userStatusLabels } from '@/lib/system-user'
import { usePermissions } from '@/hooks/use-permissions'
import { useGoBack } from '@/hooks/use-go-back'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
import { DeptMemberAddDialog } from './components/dept-member-add-dialog'

const PAGE_SIZE = 20

type StatusFilter = 'all' | SystemUserStatus

interface MemberSearchQuery {
  keyword: string
  status: StatusFilter
}

function createSearchQuery(): MemberSearchQuery {
  return { keyword: '', status: 'all' }
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

function matchesKeyword(member: DepartmentMemberItem, keyword: string): boolean {
  const target = keyword.trim().toLocaleLowerCase()
  if (!target) {
    return true
  }
  return [member.displayName, member.phone ?? ''].some((value) =>
    value.toLocaleLowerCase().includes(target)
  )
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface SystemDeptMembersPageProps {
  departmentId: string
  departmentName?: string
}

export function SystemDeptMembersPage({
  departmentId,
  departmentName,
}: SystemDeptMembersPageProps) {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [draft, setDraft] = useState<MemberSearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<MemberSearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [addOpen, setAddOpen] = useState(false)
  const [removeTarget, setRemoveTarget] =
    useState<DepartmentMemberItem | null>(null)

  const canManage = can(['system:user:dept'])
  const columnCount = canManage ? 7 : 6

  const membersQuery = useQuery({
    queryFn: ({ signal }) => fetchDepartmentMembers(departmentId, signal),
    queryKey: ['department-members', departmentId],
  })

  const members = useMemo(
    () => membersQuery.data?.items ?? [],
    [membersQuery.data]
  )

  const assignedUserIds = useMemo(
    () => new Set(members.map((member) => member.userId)),
    [members]
  )

  const filtered = useMemo(
    () =>
      members.filter((member) => {
        if (applied.status !== 'all' && member.status !== applied.status) {
          return false
        }
        return matchesKeyword(member, applied.keyword)
      }),
    [applied, members]
  )

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: ['department-members', departmentId],
    })
  }, [departmentId, queryClient])

  const removeMutation = useMutation({
    mutationFn: (member: DepartmentMemberItem) =>
      removeDepartmentMember(departmentId, member.userId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setRemoveTarget(null)
      await refresh()
    },
  })

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  const goBack = useGoBack(() => {
    void navigate({ params: { _splat: 'system/dept' }, to: '/$' })
  })

  return (
    <Page>
      <PageHeader
        title={departmentName ? `部门成员 · ${departmentName}` : '部门成员'}
        breadcrumbTail={departmentName}
        back={{ label: '返回部门列表', onClick: goBack }}
        actions={
          canManage && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus />
              添加成员
            </Button>
          )
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='用户昵称或手机号'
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
              { label: '正常', value: 'ACTIVE' },
              { label: '禁用', value: 'DISABLED' },
            ]}
            value={draft.status}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                status: (value ?? 'all') as StatusFilter,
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
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead>用户昵称</TableHead>
              <TableHead className='w-34'>手机号</TableHead>
              <TableHead className='w-32'>账号类型</TableHead>
              <TableHead className='w-24'>归属</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-38'>加入时间</TableHead>
              {canManage && (
                <TableHead className='sticky right-0 z-30 w-28 bg-table-header shadow-sticky-right'>
                  操作
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {membersQuery.isPending ? (
              <DataTableSkeleton columnCount={columnCount} rows={6} />
            ) : membersQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={columnCount}
                onRetry={() => void membersQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={columnCount}
                title='暂无成员'
                description='可通过「添加成员」把普通用户加入当前部门'
              />
            ) : (
              rows.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell className='font-medium'>
                    {member.displayName}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {member.phone || '—'}
                  </TableCell>
                  <TableCell>{resolveAccountTypeLabel(member.role)}</TableCell>
                  <TableCell>
                    <Badge
                      variant={member.isPrimary ? 'success' : 'secondary'}
                    >
                      {member.isPrimary ? '主部门' : '兼属'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge
                      dot
                      variant={member.status === 'ACTIVE' ? 'success' : 'warning'}
                    >
                      {userStatusLabels[member.status] ?? member.status}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(member.joinedAt)}
                  </TableCell>
                  {canManage && (
                    <TableCell className='sticky right-0 z-10 w-28 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'>
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => setRemoveTarget(member)}
                      >
                        移除
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={membersQuery.isFetching}
          page={currentPage}
          pageSize={pageSize}
          total={filtered.length}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <DeptMemberAddDialog
        key={departmentId}
        assignedUserIds={assignedUserIds}
        departmentId={departmentId}
        open={addOpen}
        onAdded={() => void refresh()}
        onOpenChange={setAddOpen}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title='移除成员'
        desc={
          removeTarget
            ? `确认将「${removeTarget.displayName}」移出当前部门吗？`
            : ''
        }
        confirmText='移除'
        destructive
        isLoading={removeMutation.isPending}
        onOpenChange={(open) =>
          !open && !removeMutation.isPending && setRemoveTarget(null)
        }
        handleConfirm={() => {
          if (removeTarget) {
            removeMutation.mutate(removeTarget)
          }
        }}
      />
    </Page>
  )
}

export default SystemDeptMembersPage
