import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteGeoRegion,
  fetchGeoClimateZones,
  fetchGeoRegion,
  fetchGeoRegions,
  reviewGeoRegion,
} from '@/api/modules/geo'
import type { GeoRegion, GeoReviewAction, GeoReviewStatus } from '@/types/geo'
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
import { RegionFormDialog, StandardTextDialog } from './components/region-dialogs'

const PAGE_SIZE = 20
const COLUMNS = 8

const ACTION_TH = 'sticky right-0 z-30 w-56 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-56 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

const STATUS_LABELS: Record<GeoReviewStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  PUBLISHED: '已发布',
  DISABLED: '已停用',
  REJECTED: '已驳回',
}

const STATUS_VARIANTS: Record<
  GeoReviewStatus,
  'secondary' | 'outline' | 'success' | 'warning' | 'destructive-soft'
> = {
  DRAFT: 'outline',
  PENDING_REVIEW: 'warning',
  APPROVED: 'secondary',
  PUBLISHED: 'success',
  DISABLED: 'outline',
  REJECTED: 'destructive-soft',
}

const NEXT_ACTIONS: Record<
  GeoReviewStatus,
  Array<{ action: GeoReviewAction; label: string }>
> = {
  DRAFT: [{ action: 'SUBMIT', label: '提交审核' }],
  REJECTED: [{ action: 'SUBMIT', label: '重新提交' }],
  PENDING_REVIEW: [
    { action: 'APPROVE', label: '通过' },
    { action: 'REJECT', label: '驳回' },
  ],
  APPROVED: [{ action: 'PUBLISH', label: '发布' }],
  PUBLISHED: [{ action: 'DISABLE', label: '停用' }],
  DISABLED: [],
}

/**
 * 表格里展示的编码：优先国标六位码，未回填时用内部序号码（R + 三位序号）。
 * 业务键仍是「省份-城市名」（用于跨表引用），不放表格里占位——
 * 中文编码在列表里既不可读也不利于核对，业务键保留在编辑弹窗与详情中。
 */
function displayCode(region: GeoRegion): string {
  if (region.nationalCode) return region.nationalCode
  if (region.sourceNo != null) return `R${String(region.sourceNo).padStart(3, '0')}`
  return '—'
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function GeoRegionPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | GeoReviewStatus>('ALL')
  const [applied, setApplied] = useState<{
    keyword: string
    status: 'ALL' | GeoReviewStatus
  }>({ keyword: '', status: 'ALL' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<GeoRegion | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<GeoRegion | null>(null)
  const [rejectTarget, setRejectTarget] = useState<GeoRegion | null>(null)

  // 分区只作为编辑弹窗的下拉选项，不再单独占一个页签
  const zonesQuery = useQuery({
    queryKey: ['geo-climate-zones'],
    queryFn: () => fetchGeoClimateZones({ page: 1, pageSize: 50 }),
  })

  const regionsQuery = useQuery({
    queryKey: ['geo-regions', applied, page, pageSize],
    queryFn: ({ signal }) =>
      fetchGeoRegions(
        {
          page,
          pageSize,
          keyword: applied.keyword || undefined,
          status: applied.status === 'ALL' ? undefined : applied.status,
        },
        signal
      ),
  })

  const detailQuery = useQuery({
    queryKey: ['geo-region-detail', detailId],
    queryFn: () => fetchGeoRegion(detailId!),
    enabled: Boolean(detailId),
  })

  const reviewMutation = useMutation({
    mutationFn: ({
      region,
      action,
      note,
    }: {
      region: GeoRegion
      action: GeoReviewAction
      note?: string
    }) => reviewGeoRegion(region.id, action, note),
    onSuccess: () => {
      toast.success('状态已更新')
      void queryClient.invalidateQueries({ queryKey: ['geo-regions'] })
      void queryClient.invalidateQueries({ queryKey: ['geo-region-detail'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const deleteMutation = useMutation({
    mutationFn: (region: GeoRegion) => deleteGeoRegion(region.id),
    onSuccess: () => {
      toast.success('草稿已删除')
      setDeleteTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['geo-regions'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const total = regionsQuery.data?.total ?? 0
  const rows = useMemo(() => regionsQuery.data?.items ?? [], [regionsQuery.data])

  const applyFilter = () => {
    setPage(1)
    setApplied({ keyword: keyword.trim(), status: statusFilter })
  }
  const resetFilter = () => {
    setKeyword('')
    setStatusFilter('ALL')
    setPage(1)
    setApplied({ keyword: '', status: 'ALL' })
  }

  const canUpdate = can(['system:md:region:edit'])
  const canCreate = can(['system:md:region:add'])
  const canDelete = can(['system:md:region:remove'])
  const canReview = can(['system:md:region:approve'])
  const canPublish = can(['system:md:region:publish'])

  return (
    <Page>
      <PageHeader
        title='地区与标准'
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus />
              新增城市
            </Button>
          ) : null
        }
      >
        <p className='text-muted-foreground text-sm'>
          共 {total} 个城市，按「省份-城市名」生成业务编码；发布后不可改名，需变更请先停用并登记编码重定向。
        </p>
      </PageHeader>

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键字</span>
          <Input
            className='w-56'
            placeholder='城市 / 省份 / 编码'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') applyFilter()
            }}
          />
        </div>
        {/* <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>状态</span>
          <Select
            value={statusFilter}
            onValueChange={(value) =>
              setStatusFilter((value ?? 'ALL') as 'ALL' | GeoReviewStatus)
            }
          >
            <SelectTrigger className='w-36'>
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
        </div> */}
        <Button variant='outline' onClick={applyFilter}>
          查询
        </Button>
        <Button variant='outline' onClick={resetFilter}>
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
              <TableHead className='w-24'>编码</TableHead>
              <TableHead className='w-20'>省份</TableHead>
              <TableHead className='w-48'>城市</TableHead>
              <TableHead className='w-32'>热工分区</TableHead>
              <TableHead className='w-28'>一级分区</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-28'>更新时间</TableHead>
              {/* <TableHead className={ACTION_TH}>操作</TableHead> */}
            </TableRow>
          </TableHeader>
          <TableBody>
            {regionsQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMNS} rows={8} />
            ) : regionsQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMNS}
                onRetry={() => void regionsQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMNS}
                title='没有符合条件的城市'
                description='调整关键字或状态后重试'
              />
            ) : (
              rows.map((region) => (
                <TableRow key={region.id} className='group/row'>
                  <TableCell className='text-muted-foreground font-mono text-xs'>
                    {displayCode(region)}
                  </TableCell>
                  <TableCell>{region.provinceName ?? '—'}</TableCell>
                  <TableCell className='font-medium'>{region.name}</TableCell>
                  <TableCell>
                    <span className='font-medium'>{region.climateZoneCode ?? '—'}</span>
                    {region.zoneLevelTwo ? (
                      <span className='text-muted-foreground ml-1 text-xs'>
                        {region.zoneLevelTwo}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-sm'>
                    {region.zoneLevelOne ?? '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANTS[region.status]}>
                      {STATUS_LABELS[region.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {new Date(region.updatedAt).toLocaleDateString('zh-CN')}
                  </TableCell>
                  {/* <TableCell className={ACTION_TD}>
                    <div className='flex flex-wrap gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDetailId(region.id)}
                      >
                        标准文本
                      </Button>
                      {canUpdate && region.status !== 'PUBLISHED' && (
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => {
                            setEditing(region)
                            setFormOpen(true)
                          }}
                        >
                          编辑
                        </Button>
                      )}
                      {canDelete && region.status === 'DRAFT' && (
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => setDeleteTarget(region)}
                        >
                          删除
                        </Button>
                      )}
                      {NEXT_ACTIONS[region.status].map(({ action, label }) => {
                        const allowed =
                          action === 'PUBLISH' || action === 'DISABLE'
                            ? canPublish
                            : canReview
                        if (!allowed) return null
                        return (
                          <Button
                            key={action}
                            size='sm'
                            variant={action === 'REJECT' ? 'outline' : 'ghost'}
                            disabled={reviewMutation.isPending}
                            onClick={() => {
                              if (action === 'REJECT') {
                                setRejectTarget(region)
                                return
                              }
                              reviewMutation.mutate({ region, action })
                            }}
                          >
                            {label}
                          </Button>
                        )
                      })}
                    </div>
                  </TableCell> */}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={regionsQuery.isFetching}
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <RegionFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        region={editing}
        zones={zonesQuery.data?.items ?? []}
      />

      <StandardTextDialog
        open={Boolean(detailId)}
        onOpenChange={(open) => {
          if (!open) setDetailId(null)
        }}
        region={detailQuery.data ?? null}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title='删除草稿城市'
        desc={`确认删除「${deleteTarget?.name ?? ''}」？只有草稿可以删除，已提交或已发布的请使用停用。`}
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        handleConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
      />

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null)
        }}
        title='驳回城市'
        desc={`驳回「${rejectTarget?.name ?? ''}」需要填写原因，原因会写入审计日志。`}
        confirmText='确认驳回'
        isLoading={reviewMutation.isPending}
        handleConfirm={() => {
          if (!rejectTarget) return
          const note = window.prompt('请输入驳回原因')
          if (!note) {
            toast.error('驳回必须填写原因')
            return
          }
          reviewMutation.mutate({ region: rejectTarget, action: 'REJECT', note })
          setRejectTarget(null)
        }}
      />
    </Page>
  )
}

export default GeoRegionPage
