import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { addDepartmentMember } from '@/api/modules/system-org'
import { fetchUsers } from '@/api/modules/users'
import { BusinessError, HttpRequestError } from '@/types/error'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const PAGE_SIZE = 10
const COLUMN_COUNT = 4

export interface DeptMemberAddDialogProps {
  departmentId: string
  /** 已在当前部门中的用户：行内按钮置灰不可重复添加 */
  assignedUserIds: ReadonlySet<string>
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 添加成功后由外层刷新成员列表 */
  onAdded: () => void
}

export function DeptMemberAddDialog({
  departmentId,
  assignedUserIds,
  open,
  onOpenChange,
  onAdded,
}: DeptMemberAddDialogProps) {
  const queryClient = useQueryClient()
  const [draftKeyword, setDraftKeyword] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)

  const candidateQuery = useQuery({
    enabled: open,
    queryFn: ({ signal }) =>
      fetchUsers(
        {
          keyword: keyword || undefined,
          page,
          pageSize: PAGE_SIZE,
          role: 'NORMAL_USER',
        },
        signal
      ),
    queryKey: ['dept-member-candidates', keyword, page],
  })

  const rows = candidateQuery.data?.items ?? []
  const total = candidateQuery.data?.total ?? 0

  const addMutation = useMutation({
    mutationFn: (userId: string) =>
      addDepartmentMember(departmentId, { userId }),
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '操作失败，请稍后重试'
      )
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      await queryClient.invalidateQueries({
        queryKey: ['dept-member-candidates'],
      })
      onAdded()
    },
  })

  const existingIds = useMemo(() => assignedUserIds, [assignedUserIds])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => addMutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>添加部门成员</DialogTitle>
        </DialogHeader>

        <div className='flex flex-wrap items-end gap-3'>
          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>
              关键词
            </span>
            <Input
              className='w-56'
              placeholder='姓名、账号或手机号'
              value={draftKeyword}
              onChange={(event) => setDraftKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  setKeyword(draftKeyword.trim())
                  setPage(1)
                }
              }}
            />
          </div>
          <Button
            variant='outline'
            onClick={() => {
              setKeyword(draftKeyword.trim())
              setPage(1)
            }}
          >
            查询
          </Button>
          <Button
            variant='outline'
            onClick={() => {
              setDraftKeyword('')
              setKeyword('')
              setPage(1)
            }}
          >
            <RotateCcw />
            重置
          </Button>
        </div>

        <div className='overflow-hidden rounded-lg border border-input'>
          <Table
            className='min-w-2xl'
            containerClassName='max-h-80 overflow-y-auto'
          >
            <TableHeader>
              <TableRow>
                <TableHead>用户</TableHead>
                <TableHead className='w-32'>手机号</TableHead>
                <TableHead className='w-48'>邮箱</TableHead>
                <TableHead className='w-28'>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {candidateQuery.isPending ? (
                <DataTableSkeleton columnCount={COLUMN_COUNT} rows={4} />
              ) : candidateQuery.isError ? (
                <DataTableState
                  variant='error'
                  colSpan={COLUMN_COUNT}
                  onRetry={() => void candidateQuery.refetch()}
                />
              ) : rows.length === 0 ? (
                <DataTableState
                  variant='empty'
                  colSpan={COLUMN_COUNT}
                  title='没有可添加的普通用户'
                />
              ) : (
                rows.map((user) => {
                  const assigned = existingIds.has(user.id)
                  return (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className='min-w-0'>
                          <div className='truncate font-medium'>
                            {user.displayName}
                          </div>
                          <div className='truncate text-xs text-muted-foreground'>
                            {user.loginIdentifier ?? '—'}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className='tabular-nums'>
                        {user.phone || '—'}
                      </TableCell>
                      <TableCell className='truncate'>
                        {user.email || '—'}
                      </TableCell>
                      <TableCell>
                        <Button
                          disabled={
                            assigned ||
                            (addMutation.isPending &&
                              addMutation.variables === user.id)
                          }
                          size='inline'
                          variant='link'
                          onClick={() => addMutation.mutate(user.id)}
                        >
                          {addMutation.isPending &&
                            addMutation.variables === user.id && (
                              <Loader2 className='animate-spin' />
                            )}
                          {assigned ? '已在部门中' : '添加'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
          <DataTablePagination
            className='border-t border-split'
            isFetching={candidateQuery.isFetching}
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPageChange={setPage}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
