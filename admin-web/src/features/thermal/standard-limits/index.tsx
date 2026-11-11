import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteStandardLimit,
  fetchStandardLimits,
  reviewStandardLimit,
} from '@/api/modules/thermal'
import type {
  ThermalApplicationPart,
  ThermalBuildingType,
  ThermalReviewStatus,
  ThermalStandardLimit,
} from '@/types/thermal'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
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
import { LimitFormDialog } from './components/limit-form-dialog'

const PAGE_SIZE = 20
const COLUMNS = 8

const PART_LABELS: Record<ThermalApplicationPart, string> = {
  EXTERNAL_WALL: '外墙',
  ROOF: '屋面',
}
const TYPE_LABELS: Record<ThermalBuildingType, string> = {
  RESIDENTIAL: '居住',
  PUBLIC: '公共',
}
const STATUS_LABELS: Record<ThermalReviewStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  PUBLISHED: '已发布',
  DISABLED: '已停用',
  REJECTED: '已驳回',
}
const NEXT_ACTIONS: Record<
  ThermalReviewStatus,
  Array<{ action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable'; label: string }>
> = {
  DRAFT: [{ action: 'submit', label: '提交审核' }],
  REJECTED: [{ action: 'submit', label: '重新提交' }],
  PENDING_REVIEW: [
    { action: 'approve', label: '审核通过' },
    { action: 'reject', label: '驳回' },
  ],
  APPROVED: [{ action: 'publish', label: '发布' }],
  PUBLISHED: [{ action: 'disable', label: '停用' }],
  DISABLED: [],
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function StandardLimitsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState<'ALL' | ThermalReviewStatus>('ALL')
  const [part, setPart] = useState<'ALL' | ThermalApplicationPart>('ALL')
  const [type, setType] = useState<'ALL' | ThermalBuildingType>('ALL')
  const [applied, setApplied] = useState<{
    keyword: string
    status: 'ALL' | ThermalReviewStatus
    part: 'ALL' | ThermalApplicationPart
    type: 'ALL' | ThermalBuildingType
  }>({ keyword: '', status: 'ALL', part: 'ALL', type: 'ALL' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ThermalStandardLimit | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ThermalStandardLimit | null>(null)

  const listQuery = useQuery({
    queryKey: ['thermal-standard-limits', applied, page, pageSize],
    queryFn: ({ signal }) =>
      fetchStandardLimits(
        {
          page,
          pageSize,
          keyword: applied.keyword || undefined,
          status: applied.status === 'ALL' ? undefined : applied.status,
          applicationPart: applied.part === 'ALL' ? undefined : applied.part,
          buildingType: applied.type === 'ALL' ? undefined : applied.type,
        },
        signal
      ),
  })

  const reviewMutation = useMutation({
    mutationFn: ({
      row,
      action,
      note,
    }: {
      row: ThermalStandardLimit
      action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable'
      note?: string
    }) => reviewStandardLimit(row.id, action, note),
    onSuccess: () => {
      toast.success('状态已更新')
      void queryClient.invalidateQueries({ queryKey: ['thermal-standard-limits'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const deleteMutation = useMutation({
    mutationFn: (row: ThermalStandardLimit) => deleteStandardLimit(row.id),
    onSuccess: () => {
      toast.success('草稿已删除')
      setDeleteTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['thermal-standard-limits'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const rows = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const total = listQuery.data?.total ?? 0

  const apply = () => {
    setPage(1)
    setApplied({ keyword: keyword.trim(), status, part, type })
  }
  const reset = () => {
    setKeyword('')
    setStatus('ALL')
    setPart('ALL')
    setType('ALL')
    setPage(1)
    setApplied({ keyword: '', status: 'ALL', part: 'ALL', type: 'ALL' })
  }

  const canCreate = can(['system:thermal:add'])
  const canUpdate = can(['system:thermal:edit'])
  const canDelete = can(['system:thermal:remove'])
  const canReview = can(['system:thermal:approve'])
  const canPublish = can(['system:thermal:publish'])

  return (
    <Page>
      <PageHeader
        title='标准限值'
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus className='mr-1 size-4' />
              新增限值
            </Button>
          ) : null
        }
      >
        <p className='text-muted-foreground text-sm'>
          限值必须按「城市 + 标准 + 部位 + 建筑类型」录入；未核验的限值不会参与达标判定。
        </p>
      </PageHeader>

      <PageCard>
        <div className='mb-3 flex flex-wrap items-center gap-2'>
          <Input
            className='w-52'
            placeholder='搜索城市 / 标准 / 条款'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') apply()
            }}
          />
          <Select
            value={part}
            onValueChange={(value) =>
              setPart((value ?? 'ALL') as 'ALL' | ThermalApplicationPart)
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部部位</SelectItem>
              <SelectItem value='EXTERNAL_WALL'>外墙</SelectItem>
              <SelectItem value='ROOF'>屋面</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={type}
            onValueChange={(value) =>
              setType((value ?? 'ALL') as 'ALL' | ThermalBuildingType)
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部类型</SelectItem>
              <SelectItem value='RESIDENTIAL'>居住建筑</SelectItem>
              <SelectItem value='PUBLIC'>公共建筑</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={status}
            onValueChange={(value) =>
              setStatus((value ?? 'ALL') as 'ALL' | ThermalReviewStatus)
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部状态</SelectItem>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant='secondary' onClick={apply}>
            查询
          </Button>
          <Button variant='ghost' onClick={reset}>
            <RotateCcw className='mr-1 size-4' />
            重置
          </Button>
          <span className='text-muted-foreground ml-auto text-sm'>共 {total} 条</span>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>城市</TableHead>
              <TableHead className='w-52'>标准</TableHead>
              <TableHead className='w-20'>条款</TableHead>
              <TableHead className='w-28'>K 限值</TableHead>
              <TableHead className='w-24'>部位/类型</TableHead>
              <TableHead className='w-20'>页次</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-56'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMNS} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMNS}
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMNS}
                title='还没有标准限值'
                description='按城市与部位新增后，C 端才能给出达标判定'
              />
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className='font-medium'>{row.regionName}</div>
                    <div className='text-muted-foreground font-mono text-xs'>
                      {row.regionCode} · v{row.version}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='text-sm'>{row.basisName}</div>
                    <div className='text-muted-foreground font-mono text-xs'>
                      {row.basisCode}
                    </div>
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {row.clauseRef}
                  </TableCell>
                  <TableCell>
                    {row.limitKExclusive ? '< ' : '≤ '}
                    {row.limitKValue}
                  </TableCell>
                  <TableCell className='text-sm'>
                    {row.applicationPart ? PART_LABELS[row.applicationPart] : '未核验'}
                    {' / '}
                    {row.buildingType ? TYPE_LABELS[row.buildingType] : '未核验'}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {row.sourcePageLabel ?? '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.status === 'REJECTED' ? 'destructive' : 'secondary'}>
                      {STATUS_LABELS[row.status]}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className='flex flex-wrap gap-1'>
                      {canUpdate && (row.status === 'DRAFT' || row.status === 'REJECTED' || row.status === 'PENDING_REVIEW') && (
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => {
                            setEditing(row)
                            setFormOpen(true)
                          }}
                        >
                          编辑
                        </Button>
                      )}
                      {canDelete && row.status === 'DRAFT' && (
                        <Button size='sm' variant='ghost' onClick={() => setDeleteTarget(row)}>
                          删除
                        </Button>
                      )}
                      {NEXT_ACTIONS[row.status].map(({ action, label }) => {
                        const allowed =
                          action === 'publish' || action === 'disable' ? canPublish : canReview
                        if (!allowed) return null
                        return (
                          <Button
                            key={action}
                            size='sm'
                            variant={action === 'reject' ? 'outline' : 'ghost'}
                            disabled={reviewMutation.isPending}
                            onClick={() => {
                              if (action === 'reject') {
                                const note = window.prompt('请输入驳回原因')
                                if (!note) {
                                  toast.error('驳回必须填写原因')
                                  return
                                }
                                reviewMutation.mutate({ row, action, note })
                                return
                              }
                              reviewMutation.mutate({ row, action })
                            }}
                          >
                            {label}
                          </Button>
                        )
                      })}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size)
            setPage(1)
          }}
        />
      </PageCard>

      <LimitFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        limit={editing}
        presetRegion={null}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title='删除草稿限值'
        desc={`确认删除「${deleteTarget?.regionName ?? ''}」这条限值？只有草稿可以删除。`}
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        handleConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
      />
    </Page>
  )
}

export default StandardLimitsPage
