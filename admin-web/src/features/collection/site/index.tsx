import { useEffect, useMemo, useRef, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type {
  RunEnabledSiteTasksResult,
  SiteRecord,
  SiteRecordQuery,
} from '@/types/collection'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Download, Loader2, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteSiteRecords,
  fetchSiteRecords,
  fetchSiteTasks,
  reviewSiteRecords,
  runEnabledSiteTasks,
} from '@/api/modules/collection'
import { isSiteTaskInflight, toCollectedRangeParams } from '@/lib/collection'
import { usePageState } from '@/hooks/use-page-state'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { SiteFilterBar } from './components/site-filter-bar'
import {
  createSiteFilterValue,
  type SiteFilterValue,
} from './components/site-filter-value'
import { SiteRecordDetailSheet } from './components/site-record-detail-sheet'
import { SiteRecordList } from './components/site-record-list'
import { SiteRunStatus } from './components/site-run-status'
import { SiteSourceDialog } from './components/site-source-dialog'
import { SiteStatsPanel } from './components/site-stats-panel'

const PAGE_SIZE = 10

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

const SKIP_REASON_LABELS: Record<
  RunEnabledSiteTasksResult['skipped'][number]['reason'],
  string
> = {
  DISABLED: '已停用',
  INFLIGHT: '正在采集',
  NOT_OWNER: '非本人创建',
}

function describeSkipped(
  skipped: RunEnabledSiteTasksResult['skipped']
): string {
  const counts = new Map<string, number>()
  for (const item of skipped) {
    const label = SKIP_REASON_LABELS[item.reason] ?? item.reason
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([label, count]) => `${label} ${count} 个`)
    .join('、')
}

export default function CollectionSitePage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [draft, setDraft] = usePageState<SiteFilterValue>(
    'collection.site.filter.draft',
    createSiteFilterValue
  )
  const [applied, setApplied] = usePageState<SiteFilterValue>(
    'collection.site.filter.applied',
    createSiteFilterValue
  )
  const [page, setPage] = usePageState('collection.site.page', 1)
  const [pageSize, setPageSize] = usePageState(
    'collection.site.pageSize',
    PAGE_SIZE
  )
  const [activeRecord, setActiveRecord] = useState<SiteRecord | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{
    ids: string[]
    label: string
  } | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [sourceOpen, setSourceOpen] = useState(false)
  /** 采集记录 / 统计看板：同一页面内切换，不新增路由（动态菜单页不方便加子路由） */
  const [view, setView] = useState<'records' | 'stats'>('records')

  const canRun = can(['system:collection:manual:create'])
  const canReview = can(['system:collection:record:review'])
  const canDelete = can(['system:collection:record:remove'])

  const tasksQuery = useQuery({
    queryKey: ['collection-site-tasks'],
    queryFn: ({ signal }) => fetchSiteTasks({ page: 1, pageSize: 100 }, signal),
    staleTime: 30_000,
    // 有任务在跑就轮询；全部结束后自动停（observer 卸载也会停）
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? []
      return items.some((task) => isSiteTaskInflight(task.latestTaskStatus))
        ? 3000
        : false
    },
  })

  const tasks = tasksQuery.data?.items ?? []
  const enabledCount = tasks.filter((task) => task.enabled).length
  const inflightCount = tasks.filter((task) =>
    isSiteTaskInflight(task.latestTaskStatus)
  ).length

  const params = useMemo<SiteRecordQuery>(
    () => ({
      page,
      pageSize,
      keyword: applied.keyword.trim() || undefined,
      sourceId: applied.sourceId || undefined,
      ...toCollectedRangeParams(applied.range),
    }),
    [applied, page, pageSize]
  )

  const recordsQuery = useQuery({
    queryKey: ['collection-site-records', params],
    queryFn: ({ signal }) => fetchSiteRecords(params, signal),
    placeholderData: keepPreviousData,
  })

  const records = recordsQuery.data?.items ?? []
  const total = recordsQuery.data?.total ?? 0

  // 采集结束（进行中数量归零）时刷新记录，只做一次副作用，不在 effect 里 setState
  const previousInflight = useRef(inflightCount)
  useEffect(() => {
    if (previousInflight.current > 0 && inflightCount === 0) {
      void queryClient.invalidateQueries({
        queryKey: ['collection-site-records'],
      })
    }
    previousInflight.current = inflightCount
  }, [inflightCount, queryClient])

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['collection-site-tasks'] })
    await queryClient.invalidateQueries({
      queryKey: ['collection-site-records'],
    })
  }

  const invalidateRecords = () =>
    queryClient.invalidateQueries({ queryKey: ['collection-site-records'] })

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => deleteSiteRecords(ids),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(`已删除 ${result.deleted} 条采集记录`)
      setPendingDelete(null)
      setSelectedIds([])
      await invalidateRecords()
    },
  })

  const reviewMutation = useMutation({
    mutationFn: (input: { ids: string[]; status: 'REVIEWED' | 'REJECTED' }) =>
      reviewSiteRecords(input.ids, input.status),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result, input) => {
      toast.success(
        `已${input.status === 'REVIEWED' ? '通过' : '驳回'} ${result.updated} 条记录`
      )
      setSelectedIds([])
      await invalidateRecords()
    },
  })

  const runAllMutation = useMutation({
    mutationFn: runEnabledSiteTasks,
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      if (result.queued.length > 0) {
        toast.success(`已提交 ${result.queued.length} 个数据源的采集任务`)
      }
      if (result.skipped.length > 0) {
        toast.warning(
          `${result.skipped.length} 个数据源已跳过：${describeSkipped(result.skipped)}`
        )
      }
      if (result.queued.length === 0 && result.skipped.length === 0) {
        toast.info('没有可采集的数据源')
      }
      await queryClient.invalidateQueries({
        queryKey: ['collection-site-tasks'],
      })
    },
  })

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
    setSelectedIds([])
  }

  const resetSearch = () => {
    const empty = createSiteFilterValue()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
    setSelectedIds([])
  }

  const runAllDisabled =
    !canRun ||
    runAllMutation.isPending ||
    tasksQuery.isPending ||
    tasksQuery.isError ||
    enabledCount === 0

  return (
    <Page>
      <PageHeader
        title='网站采集'
        actions={
          <>
            {canRun ? (
              <Button
                disabled={runAllDisabled}
                onClick={() => runAllMutation.mutate()}
              >
                {runAllMutation.isPending ? (
                  <Loader2 className='animate-spin' />
                ) : (
                  <Download />
                )}
                立即采集
              </Button>
            ) : null}
            <Button variant='outline' onClick={() => setSourceOpen(true)}>
              <Settings2 />
              配置数据源
              {tasksQuery.isSuccess ? (
                <Badge variant='secondary'>{tasks.length} 个数据源</Badge>
              ) : null}
            </Button>
          </>
        }
      />

      <Tabs
        value={view}
        onValueChange={(value) => setView(value as 'records' | 'stats')}
      >
        <TabsList>
          <TabsTrigger value='records'>采集记录</TabsTrigger>
          <TabsTrigger value='stats'>统计看板</TabsTrigger>
        </TabsList>
      </Tabs>

      {view === 'stats' ? (
        <SiteStatsPanel />
      ) : (
        <>
          <SiteFilterBar
            isSearching={recordsQuery.isFetching}
            tasks={tasks}
            value={draft}
            onChange={setDraft}
            onReset={resetSearch}
            onSearch={applySearch}
          />

          <SiteRunStatus
            isError={tasksQuery.isError}
            isPending={tasksQuery.isPending}
            tasks={tasks}
            onOpenSources={() => setSourceOpen(true)}
            onRetry={() => void tasksQuery.refetch()}
          />

          <PageCard className='flex flex-col overflow-hidden p-0'>
            {canReview || canDelete ? (
              <div className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-2'>
                <label className='flex items-center gap-2 text-xs text-muted-foreground'>
                  <Checkbox
                    aria-label='全选本页'
                    checked={
                      records.length > 0 &&
                      selectedIds.length === records.length
                    }
                    disabled={records.length === 0}
                    onCheckedChange={(checked) =>
                      setSelectedIds(
                        checked === true ? records.map((row) => row.id) : []
                      )
                    }
                  />
                  已选 {selectedIds.length} 条 / 本页 {records.length} 条
                </label>
                <div className='flex flex-wrap items-center gap-2'>
                  {canReview ? (
                    <>
                      <Button
                        disabled={
                          selectedIds.length === 0 || reviewMutation.isPending
                        }
                        size='sm'
                        variant='outline'
                        onClick={() =>
                          reviewMutation.mutate({
                            ids: selectedIds,
                            status: 'REVIEWED',
                          })
                        }
                      >
                        通过
                      </Button>
                      <Button
                        disabled={
                          selectedIds.length === 0 || reviewMutation.isPending
                        }
                        size='sm'
                        variant='outline'
                        onClick={() =>
                          reviewMutation.mutate({
                            ids: selectedIds,
                            status: 'REJECTED',
                          })
                        }
                      >
                        驳回
                      </Button>
                    </>
                  ) : null}
                  {canDelete ? (
                    <Button
                      aria-label='批量删除所选记录'
                      className='text-destructive'
                      disabled={
                        selectedIds.length === 0 || deleteMutation.isPending
                      }
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        setPendingDelete({
                          ids: selectedIds,
                          label: `已选 ${selectedIds.length} 条记录`,
                        })
                      }
                    >
                      删除
                    </Button>
                  ) : null}
                  <Button
                    disabled={selectedIds.length === 0}
                    size='sm'
                    variant='ghost'
                    onClick={() => setSelectedIds([])}
                  >
                    取消选择
                  </Button>
                </div>
              </div>
            ) : null}

            <SiteRecordList
              canDelete={canDelete}
              isError={recordsQuery.isError}
              isPending={recordsQuery.isPending}
              records={records}
              selectable={canReview || canDelete}
              selectedIds={new Set(selectedIds)}
              tasks={tasks}
              onDelete={(record) =>
                setPendingDelete({
                  ids: [record.id],
                  label: `「${record.title}」`,
                })
              }
              onOpenDetail={setActiveRecord}
              onRetry={() => void recordsQuery.refetch()}
              onToggleSelect={(id, checked) =>
                setSelectedIds((prev) =>
                  checked
                    ? [...new Set([...prev, id])]
                    : prev.filter((item) => item !== id)
                )
              }
            />
            <DataTablePagination
              className='border-t border-split'
              isFetching={recordsQuery.isFetching}
              page={page}
              pageSize={pageSize}
              total={total}
              totalText={(value) => `共 ${value} 条采集记录`}
              onPageChange={(next) => {
                setPage(next)
                setSelectedIds([])
              }}
              onPageSizeChange={(next) => {
                setPageSize(next)
                setPage(1)
                setSelectedIds([])
              }}
            />
          </PageCard>
        </>
      )}

      <SiteRecordDetailSheet
        canReview={canReview}
        isReviewing={reviewMutation.isPending}
        record={activeRecord}
        onOpenChange={(open) => {
          if (!open) setActiveRecord(null)
        }}
        onReview={(status) => {
          if (activeRecord) {
            reviewMutation.mutate({ ids: [activeRecord.id], status })
          }
        }}
      />

      <SiteSourceDialog
        isError={tasksQuery.isError}
        isPending={tasksQuery.isPending}
        open={sourceOpen}
        tasks={tasks}
        onChanged={refreshAll}
        onOpenChange={setSourceOpen}
        onRetry={() => void tasksQuery.refetch()}
      />

      <ConfirmDialog
        destructive
        desc={`确认删除${pendingDelete?.label ?? ''}吗？删除后不再出现在结果列表，数据源与运行历史不受影响。`}
        isLoading={deleteMutation.isPending}
        open={Boolean(pendingDelete)}
        title='删除采集记录'
        confirmText='删除'
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.ids)
        }}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null)
        }}
      />
    </Page>
  )
}
