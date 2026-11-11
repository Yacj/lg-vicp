import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Search, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPlatformProjects } from '@/api/modules/projects'
import { fetchReportTypes } from '@/api/modules/reports'
import {
  approveTemplateReport,
  fetchTemplateReports,
  generateTemplateReport,
  rejectTemplateReport,
  submitTemplateReportForReview,
} from '@/api/modules/report-center'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  templateReportStatuses,
  type TemplateReport,
  type TemplateReportStatus,
} from '@/types/report-center'
import { usePermissions } from '@/hooks/use-permissions'
import { useGoBack } from '@/hooks/use-go-back'
import {
  getReportTypeLabel,
  TEMPLATE_REPORT_STATE_META,
} from '@/lib/report'
import { DateTimeCell } from '@/features/reports/components/date-time-cell'
import { useReportNavigate } from '@/features/reports/lib/navigation'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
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

const ACTION_TH = 'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type StatusFilter = 'all' | TemplateReportStatus

const STATUS_OPTIONS = [
  { label: '全部状态', value: 'all' as const },
  ...templateReportStatuses.map((value) => ({
    label: TEMPLATE_REPORT_STATE_META[value].label,
    value,
  })),
]

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 模板报告：按项目查看该项目的模板报告，提交审核并由审核人决议。
 * 项目是必选范围——未选项目时不请求列表，避免跨项目混排。
 * 页面挂在隐藏路由 `/reports/template-reports`，入口是报告列表页右上角按钮；
 * 菜单「报告列表」（`/reports/center`）已改为平铺全部报告。
 */
export function TemplateReportsPage() {
  const { can } = usePermissions()
  const navigate = useReportNavigate()
  const queryClient = useQueryClient()
  const canReview = can(['system:report:review'])
  const canGenerate = can(['system:report:generate'])

  const goBack = useGoBack(() => {
    void navigate({ to: '/reports/center' })
  })

  const [projectKeywordDraft, setProjectKeywordDraft] = useState('')
  const [projectKeyword, setProjectKeyword] = useState('')
  const [projectId, setProjectId] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [rejectTarget, setRejectTarget] = useState<TemplateReport | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const [generateOpen, setGenerateOpen] = useState(false)
  const [generateType, setGenerateType] = useState('')
  const [generateDate, setGenerateDate] = useState('')

  const projectsQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPlatformProjects(
        {
          page: 1,
          pageSize: 50,
          ...(projectKeyword.trim() ? { keyword: projectKeyword.trim() } : {}),
        },
        signal
      ),
    queryKey: ['report-center-projects', projectKeyword],
  })

  const projectOptions = (projectsQuery.data?.items ?? []).map((item) => ({
    label: item.name,
    value: item.id,
  }))

  const listQuery = useQuery({
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchTemplateReports(
        {
          page,
          pageSize,
          projectId,
          ...(statusFilter === 'all' ? {} : { status: statusFilter }),
        },
        signal
      ),
    queryKey: ['template-reports', projectId, statusFilter, page, pageSize],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const typesQuery = useQuery({
    queryFn: ({ signal }) => fetchReportTypes(signal),
    queryKey: ['report-types'],
    staleTime: 5 * 60_000,
  })

  const typeOptions = (typesQuery.data?.items ?? [])
    .filter((item) => item.enabled)
    .map((item) => ({ label: item.name, value: item.code }))

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['template-reports'] })

  const actionMutation = useMutation({
    mutationFn: (input: {
      action: 'submit' | 'approve' | 'reject'
      id: string
      reason?: string
    }) => {
      switch (input.action) {
        case 'submit':
          return submitTemplateReportForReview(input.id)
        case 'approve':
          return approveTemplateReport(input.id)
        case 'reject':
          return rejectTemplateReport(input.id, input.reason ?? '')
        default:
          throw new Error('不支持的操作')
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('操作成功')
      setRejectTarget(null)
      setRejectReason('')
      await refresh()
    },
  })

  const selectedProject = projectOptions.find((item) => item.value === projectId)

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) {
        throw new Error('请先选择项目')
      }
      if (!generateType) {
        throw new Error('请选择报告类型')
      }
      return generateTemplateReport({
        projectId,
        reportType: generateType,
        ...(generateDate ? { asOfDate: generateDate } : {}),
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message || '已加入生成队列')
      setGenerateOpen(false)
      setGenerateType('')
      setGenerateDate('')
      await refresh()
    },
  })

  const openGenerate = () => {
    setGenerateType(typeOptions[0]?.value ?? '')
    setGenerateDate('')
    setGenerateOpen(true)
  }

  return (
    <Page>
      <PageHeader
        title='模板报告'
        back={{
          label: '返回全部报告',
          onClick: goBack,
        }}
        actions={
          canGenerate ? (
            <Button
              disabled={!projectId}
              title={projectId ? undefined : '请先在下方选择项目'}
              onClick={openGenerate}
            >
              <Sparkles />
              生成报告
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            项目名称
          </span>
          <div className='flex items-center gap-2'>
            <Input
              className='w-52'
              placeholder='输入项目关键词'
              value={projectKeywordDraft}
              onChange={(event) => setProjectKeywordDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  setProjectKeyword(projectKeywordDraft)
                }
              }}
            />
            <Button
              size='icon'
              variant='outline'
              onClick={() => setProjectKeyword(projectKeywordDraft)}
            >
              <Search />
              <span className='sr-only'>搜索项目</span>
            </Button>
          </div>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>项目</span>
          <Select
            items={projectOptions}
            value={projectId}
            onValueChange={(value) => {
              setProjectId(value ?? '')
              setPage(1)
            }}
          >
            <SelectTrigger className='w-72'>
              <SelectValue placeholder='选择项目' />
            </SelectTrigger>
            <SelectContent>
              {projectOptions.length === 0 ? (
                <SelectItem disabled value='__empty'>
                  没有匹配的项目
                </SelectItem>
              ) : (
                projectOptions.map((option) => (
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
            items={STATUS_OPTIONS}
            value={statusFilter}
            onValueChange={(value) => {
              setStatusFilter((value ?? 'all') as StatusFilter)
              setPage(1)
            }}
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </PageCard>

      {!projectId ? (
        <Alert>
          <AlertTitle>请选择项目</AlertTitle>
          <AlertDescription>
            模板报告按项目组织，选择项目后才会加载该项目的报告记录。
          </AlertDescription>
        </Alert>
      ) : null}

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-56'>项目 / 报告类型</TableHead>
              <TableHead className='w-24'>模板版本</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-56'>失败原因 / 审核意见</TableHead>
              <TableHead className='w-36'>生成时间</TableHead>
              <TableHead className='w-36'>通过时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!projectId ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='选择项目后展示其模板报告'
                title='尚未选择项目'
                variant='empty'
              />
            ) : listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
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
                description='该项目还没有生成过模板报告。'
                title='暂无报告'
                variant='empty'
              />
            ) : (
              rows.map((report) => {
                const state = TEMPLATE_REPORT_STATE_META[report.status]
                return (
                  <TableRow key={report.id}>
                    <TableCell>
                      <p className='truncate text-sm font-medium text-foreground'>
                        {selectedProject?.label ?? report.projectId}
                      </p>
                      <p className='truncate text-xs text-muted-foreground'>
                        {getReportTypeLabel(report.reportType)}
                      </p>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {report.templateVersion ? `v${report.templateVersion}` : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={state.variant}>
                        {state.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <p className='line-clamp-2 text-sm text-muted-foreground'>
                        {report.status === 'FAILED'
                          ? report.errorMessage || '生成失败'
                          : report.status === 'REJECTED'
                            ? report.rejectReason || '已驳回'
                            : report.approvalNote || '—'}
                      </p>
                    </TableCell>
                    <TableCell>
                      <DateTimeCell value={report.createdAt} />
                    </TableCell>
                    <TableCell>
                      <DateTimeCell value={report.approvedAt} />
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canGenerate && report.status === 'DRAFT' ? (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              actionMutation.mutate({
                                action: 'submit',
                                id: report.id,
                              })
                            }
                          >
                            提交审核
                          </Button>
                        ) : null}
                        {canReview && report.status === 'PENDING_REVIEW' ? (
                          <>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() =>
                                actionMutation.mutate({
                                  action: 'approve',
                                  id: report.id,
                                })
                              }
                            >
                              通过
                            </Button>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => {
                                setRejectTarget(report)
                                setRejectReason('')
                              }}
                            >
                              驳回
                            </Button>
                          </>
                        ) : null}
                        {actionMutation.isPending &&
                        (report.status === 'DRAFT' ||
                          report.status === 'PENDING_REVIEW') ? (
                          <Loader2 className='size-3 animate-spin text-muted-foreground' />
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

      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => !open && setRejectTarget(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>驳回报告</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? getReportTypeLabel(rejectTarget.reportType)
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-1.5'>
            <Label htmlFor='template-report-reject'>
              驳回原因 <span className='text-destructive'>*</span>
            </Label>
            <Textarea
              id='template-report-reject'
              maxLength={500}
              placeholder='必填，将展示给报告创建人'
              rows={3}
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setRejectTarget(null)}>
              取消
            </Button>
            <Button
              disabled={actionMutation.isPending}
              onClick={() => {
                const reason = rejectReason.trim()
                if (!reason) {
                  toast.warning('请填写驳回原因')
                  return
                }
                if (!rejectTarget) {
                  return
                }
                actionMutation.mutate({
                  action: 'reject',
                  id: rejectTarget.id,
                  reason,
                })
              }}
            >
              {actionMutation.isPending ? <Loader2 className='animate-spin' /> : null}
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={generateOpen} onOpenChange={setGenerateOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>生成模板报告</DialogTitle>
            <DialogDescription>
              {selectedProject
                ? `将按「${selectedProject.label}」已确认的数据生成报告，生成任务进入队列后可在列表查看进度。`
                : '请先选择项目。'}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-1.5'>
              <Label>报告类型</Label>
              <Select
                items={typeOptions}
                value={generateType}
                onValueChange={(value) => setGenerateType(value ?? '')}
              >
                <SelectTrigger className='w-full'>
                  <SelectValue placeholder='选择报告类型' />
                </SelectTrigger>
                <SelectContent>
                  {typeOptions.length === 0 ? (
                    <SelectItem disabled value='__empty'>
                      暂无可用的报告类型
                    </SelectItem>
                  ) : (
                    typeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              {typesQuery.isError ? (
                <p className='text-xs text-destructive'>
                  {errorMessage(typesQuery.error)}
                </p>
              ) : null}
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='template-report-as-of'>数据基准日</Label>
              <Input
                id='template-report-as-of'
                type='date'
                value={generateDate}
                onChange={(event) => setGenerateDate(event.target.value)}
              />
              <p className='text-xs text-muted-foreground'>
                留空表示使用当前已确认的最新数据。
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setGenerateOpen(false)}>
              取消
            </Button>
            <Button
              disabled={generateMutation.isPending || !generateType}
              onClick={() => generateMutation.mutate()}
            >
              {generateMutation.isPending ? (
                <Loader2 className='animate-spin' />
              ) : null}
              加入生成队列
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

export default TemplateReportsPage
