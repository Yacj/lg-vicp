import { useMemo, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, FileCheck, RotateCcw, Search } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchPlatformProjects,
  fetchPlatformProject,
} from '@/api/modules/projects'
import { deleteReport, fetchPlatformReportList } from '@/api/modules/reports'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { PlatformReportListItem, ReportStatus } from '@/types/report'
import { usePermissions } from '@/hooks/use-permissions'
import {
  reportStateMeta,
  getReportTypeLabel,
  REPORT_STATE_META,
} from '@/lib/report'
import { DateTimeCell } from '@/features/reports/components/date-time-cell'
import { useReportNavigate } from '@/features/reports/lib/navigation'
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

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

/** 「全部项目」哨兵值，避免把空字符串当业务值传给 Select。 */
const ALL_PROJECTS = '__all'

const ACTION_TH = 'sticky right-0 z-30 w-28 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-28 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type StatusFilter = 'all' | ReportStatus

const STATUS_OPTIONS = Object.entries(REPORT_STATE_META).map(
  ([value, meta]) => ({ label: meta.label, value })
)

interface PlatformReportsPageProps {
  /** 从项目详情带过来的项目范围，仅作为初始筛选值，可切回「全部项目」。 */
  initialProjectId?: string
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 报告列表（后端菜单「报告列表」= `/reports/center`）。
 *
 * 默认平铺平台内**全部**报告，不强制先选项目；项目只是可选的筛选维度，
 * 从项目详情进入时会带上 `?projectId=` 预选该项目的报告。
 * 模板报告的生成与审核独立在 `/reports/template-reports`。
 */
export function PlatformReportsPage({
  initialProjectId,
}: PlatformReportsPageProps) {
  const { can } = usePermissions()
  const navigate = useReportNavigate()
  const queryClient = useQueryClient()
  const canRemove = can(['system:report:generate'])
  const canViewTemplateReports = can([
    'system:report:generate',
    'system:report:review',
  ])

  const [keywordDraft, setKeywordDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [projectId, setProjectId] = useState(initialProjectId ?? '')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [pendingDelete, setPendingDelete] =
    useState<PlatformReportListItem | null>(null)

  const listQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPlatformReportList(
        {
          page,
          pageSize,
          ...(keyword ? { keyword } : {}),
          ...(projectId ? { projectId } : {}),
          ...(status === 'all' ? {} : { status }),
        },
        signal
      ),
    queryKey: ['platform-reports', { keyword, projectId, status }, page, pageSize],
  })

  const projectsQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchPlatformProjects({ page: 1, pageSize: 200 }, signal),
    queryKey: ['report-filter-projects'],
    staleTime: 5 * 60_000,
  })

  const projectOptions = useMemo(
    () =>
      (projectsQuery.data?.items ?? []).map((item) => ({
        label: item.name,
        value: item.id,
      })),
    [projectsQuery.data]
  )

  /** 预选项目可能不在前 200 条里，单独取名称，避免下拉框显示成 ID。 */
  const scopedProjectQuery = useQuery({
    enabled:
      Boolean(projectId) &&
      !projectOptions.some((option) => option.value === projectId),
    queryFn: ({ signal }) => fetchPlatformProject(projectId, signal),
    queryKey: ['report-filter-project', projectId],
    staleTime: 5 * 60_000,
  })

  const projectSelectItems = useMemo(() => {
    const items = [{ label: '全部项目', value: ALL_PROJECTS }, ...projectOptions]
    const scopedName = scopedProjectQuery.data?.project?.name
    // 预选项目不在前 200 条里时补一条，否则触发器会回退成显示项目 ID
    if (
      projectId &&
      scopedName &&
      !projectOptions.some((option) => option.value === projectId)
    ) {
      items.splice(1, 0, { label: scopedName, value: projectId })
    }
    return items
  }, [projectId, projectOptions, scopedProjectQuery.data])

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0
  const hasFilter = Boolean(keyword) || Boolean(projectId) || status !== 'all'

  const deleteMutation = useMutation({
    mutationFn: (report: PlatformReportListItem) => deleteReport(report.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPendingDelete(null)
      await queryClient.invalidateQueries({ queryKey: ['platform-reports'] })
    },
  })

  const applyKeyword = () => {
    setKeyword(keywordDraft.trim())
    setPage(1)
  }

  const resetSearch = () => {
    setKeywordDraft('')
    setKeyword('')
    setProjectId('')
    setStatus('all')
    setPage(1)
  }

  const openDetail = (report: PlatformReportListItem) => {
    void navigate({
      params: { id: report.id },
      to: '/reports/$id',
    })
  }

  return (
    <Page>
      <PageHeader
        title='报告列表'
        actions={
          <div className='flex items-center gap-2'>
            {canViewTemplateReports ? (
              <Button
                variant='outline'
                onClick={() =>
                  void navigate({ to: '/reports/template-reports' })
                }
              >
                <FileCheck />
                模板报告
              </Button>
            ) : null}
            <Button
              disabled={listQuery.isFetching}
              variant='outline'
              onClick={() => void listQuery.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
          </div>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-60'
            placeholder='报告标题、摘要或生成人'
            value={keywordDraft}
            onChange={(event) => setKeywordDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applyKeyword()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>项目</span>
          <Select
            items={projectSelectItems}
            value={projectId || ALL_PROJECTS}
            onValueChange={(value) => {
              setProjectId(
                !value || value === ALL_PROJECTS ? '' : (value as string)
              )
              setPage(1)
            }}
          >
            <SelectTrigger className='w-64'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projectSelectItems.length === 1 ? (
                <SelectItem disabled value='__empty'>
                  暂无可选项目
                </SelectItem>
              ) : (
                projectSelectItems.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>状态</span>
          <Select
            items={[{ label: '全部状态', value: 'all' }, ...STATUS_OPTIONS]}
            value={status}
            onValueChange={(value) => {
              setStatus((value ?? 'all') as StatusFilter)
              setPage(1)
            }}
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button variant='outline' onClick={applyKeyword}>
          <Search />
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
              <TableHead className='w-72'>报告</TableHead>
              <TableHead className='w-32'>报告类型</TableHead>
              <TableHead className='w-24'>生成人</TableHead>
              <TableHead className='w-44'>来源项目 / AI 对话</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-36'>生成时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={errorMessage(listQuery.error)}
                variant='error'
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={
                  hasFilter
                    ? '当前筛选条件下没有报告，换个项目或状态试试。'
                    : '在项目 AI 或对话中生成报告后，会汇总到这里。'
                }
                title={hasFilter ? '没有匹配的报告' : '还没有报告'}
                variant='empty'
              />
            ) : (
              rows.map((report) => {
                const state = reportStateMeta(report)
                const source = report.project
                  ? { id: report.project.id, name: report.project.name, type: '项目' }
                  : report.conversation
                    ? {
                        id: report.conversation.id,
                        name: report.conversation.title,
                        type: 'AI 对话',
                      }
                    : null
                return (
                  <TableRow key={report.id}>
                    <TableCell>
                      <div className='min-w-0'>
                        <button
                          className='block max-w-full truncate text-left text-sm font-medium text-foreground hover:text-primary'
                          type='button'
                          onClick={() => openDetail(report)}
                        >
                          {report.title}
                        </button>
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {getReportTypeLabel(report.reportType)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {report.creator?.name || '—'}
                    </TableCell>
                    <TableCell>
                      {source ? (
                        <div className='flex min-w-0 items-center gap-1.5'>
                          <span className='shrink-0 text-xs text-fg-tertiary'>
                            {source.type}
                          </span>
                          {report.project ? (
                            <button
                              className='truncate text-sm text-primary hover:underline'
                              type='button'
                              onClick={() =>
                                void navigate({
                                  params: { id: source.id },
                                  to: '/project/$id',
                                })
                              }
                            >
                              {source.name}
                            </button>
                          ) : (
                            <span className='truncate text-sm text-foreground'>
                              {source.name}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className='text-sm text-muted-foreground'>独立报告</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={state.variant}>
                        {state.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <DateTimeCell value={report.createdAt} />
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => openDetail(report)}
                        >
                          <ExternalLink />
                          详情
                        </Button>
                        {canRemove ? (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => setPendingDelete(report)}
                          >
                            删除
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={listQuery.isFetching}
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

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title='删除报告'
        desc={
          pendingDelete
            ? `删除「${pendingDelete.title}」后会同时取消发布状态，且无法恢复。`
            : ''
        }
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) =>
          !open && !deleteMutation.isPending && setPendingDelete(null)
        }
        handleConfirm={() => {
          if (pendingDelete) {
            deleteMutation.mutate(pendingDelete)
          }
        }}
      />
    </Page>
  )
}

export default PlatformReportsPage
