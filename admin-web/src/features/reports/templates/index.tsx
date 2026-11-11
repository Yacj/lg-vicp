import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteReportTemplate,
  fetchReportTemplates,
  runReportTemplateWorkflow,
  validateReportTemplate,
} from '@/api/modules/report-center'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { WorkflowActionInput } from '@/types/professional'
import type {
  ReportTemplate,
  ReportTemplateViolation,
} from '@/types/report-center'
import { usePermissions } from '@/hooks/use-permissions'
import {
  reportSectionLabel,
  TEMPLATE_STATUS_META,
  templateActions,
} from '@/lib/report'
import { DateTimeCell } from '@/features/reports/components/date-time-cell'
import { ReportTemplateDialog } from './components/report-template-dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
const COLUMN_COUNT = 6

const ACTION_TH = 'sticky right-0 z-30 w-40 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-40 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type StatusFilter = 'all' | 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'DISABLED' | 'REJECTED'

const STATUS_OPTIONS: { label: string, value: StatusFilter }[] = [
  { label: '全部状态', value: 'all' },
  { label: '草稿', value: 'DRAFT' },
  { label: '待审核', value: 'PENDING_REVIEW' },
  { label: '已通过', value: 'APPROVED' },
  { label: '已发布', value: 'PUBLISHED' },
  { label: '已停用', value: 'DISABLED' },
  { label: '已驳回', value: 'REJECTED' },
]

type ConfirmKind = 'submit' | 'publish' | 'disable' | 'new-version' | 'delete'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 报告模板：版本化审核实体（DRAFT → PENDING_REVIEW → APPROVED → PUBLISHED → DISABLED）。
 * 只有发布版本会被报告生成引用，因此提交/发布前先做结构校验。
 */
export function ReportTemplatesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const canAdd = can(['system:report:template:add'])
  const canEdit = can(['system:report:template:edit'])
  const canRemove = can(['system:report:template:remove'])
  const canApprove = can(['system:report:template:approve'])
  const canPublish = can(['system:report:template:publish'])

  const [keywordDraft, setKeywordDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [statusDraft, setStatusDraft] = useState<StatusFilter>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ReportTemplate | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<{
    kind: ConfirmKind
    template: ReportTemplate
  } | null>(null)
  const [approveTarget, setApproveTarget] = useState<ReportTemplate | null>(null)
  const [approveNote, setApproveNote] = useState('')
  const [rejectTarget, setRejectTarget] = useState<ReportTemplate | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [validateTarget, setValidateTarget] = useState<ReportTemplate | null>(null)
  const [violations, setViolations] = useState<ReportTemplateViolation[]>([])

  const listQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchReportTemplates(
        {
          ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
          page,
          pageSize,
          ...(status === 'all'
            ? {}
            : { status: status as ReportTemplate['status'] }),
        },
        signal
      ),
    queryKey: ['report-templates', keyword, status, page, pageSize],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['report-templates'] })

  const workflowMutation = useMutation({
    mutationFn: (input: { id: string, action: WorkflowActionInput }) =>
      runReportTemplateWorkflow(input.id, input.action),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('操作成功')
      setConfirmTarget(null)
      setApproveTarget(null)
      setApproveNote('')
      setRejectTarget(null)
      setRejectReason('')
      await refresh()
    },
  })

  const validateMutation = useMutation({
    mutationFn: (id: string) => validateReportTemplate(id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: (result) => setViolations(result.violations),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteReportTemplate(id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('模板已删除')
      setConfirmTarget(null)
      await refresh()
    },
  })

  const applySearch = () => {
    setKeyword(keywordDraft)
    setStatus(statusDraft)
    setPage(1)
  }

  const resetSearch = () => {
    setKeywordDraft('')
    setKeyword('')
    setStatusDraft('all')
    setStatus('all')
    setPage(1)
  }

  const openCreate = () => {
    setEditing(null)
    setDialogOpen(true)
  }

  const openEdit = (template: ReportTemplate) => {
    setEditing(template)
    setDialogOpen(true)
  }

  const confirmCopy = (() => {
    const kind = confirmTarget?.kind
    switch (kind) {
      case 'submit':
        return {
          confirmText: '提交审核',
          desc: '提交后模板进入审核队列，审核期间不可修改。',
          destructive: false,
          title: '提交模板审核',
        }
      case 'publish':
        return {
          confirmText: '发布',
          desc: '发布后该版本可被报告生成引用，旧版本会被自动停用。',
          destructive: false,
          title: '发布模板版本',
        }
      case 'disable':
        return {
          confirmText: '停用',
          desc: '停用后不再用于新报告生成，已生成的报告不受影响。',
          destructive: true,
          title: '停用模板版本',
        }
      case 'new-version':
        return {
          confirmText: '创建新版本',
          desc: '将基于当前版本创建草稿，可继续调整章节后重新提交审核。',
          destructive: false,
          title: '创建新版本',
        }
      case 'delete':
        return {
          confirmText: '删除',
          desc: '仅草稿、已驳回或已停用的模板可删除，删除后不可恢复。',
          destructive: true,
          title: '删除模板',
        }
      default:
        return { confirmText: '', desc: '', destructive: false, title: '' }
    }
  })()

  const confirmPending = workflowMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='报告模板'
        actions={
          <>
            <Button
              disabled={listQuery.isFetching}
              variant='outline'
              onClick={() => void listQuery.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd ? (
              <Button onClick={openCreate}>
                <Plus />
                新增模板
              </Button>
            ) : null}
          </>
        }
      />

      <Alert>
        <AlertTriangle />
        <AlertTitle>高级配置</AlertTitle>
        <AlertDescription>
          修改已发布模板的章节结构会影响后续生成的报告，建议由技术管理员维护。
        </AlertDescription>
      </Alert>

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-60'
            placeholder='模板名称或编码'
            value={keywordDraft}
            onChange={(event) => setKeywordDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>状态</span>
          <Select
            items={STATUS_OPTIONS}
            value={statusDraft}
            onValueChange={(value) =>
              setStatusDraft((value ?? 'all') as StatusFilter)
            }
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
              <TableHead className='w-56'>模板</TableHead>
              <TableHead className='w-60'>章节配置</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-36'>依据</TableHead>
              <TableHead className='w-32'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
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
                description='可先新增一个模板草稿，再提交审核。'
                title='暂无模板'
                variant='empty'
              />
            ) : (
              rows.map((template) => {
                const statusMeta =
                  TEMPLATE_STATUS_META[template.status] ?? TEMPLATE_STATUS_META.DRAFT
                const enabledSections = template.sections.filter(
                  (section) => section.enabled
                )
                const actions = templateActions(template.status)
                return (
                  <TableRow key={template.id}>
                    <TableCell>
                      <div className='min-w-0'>
                        <p className='truncate text-sm font-medium text-foreground'>
                          {template.name}
                        </p>
                        <p className='truncate font-mono text-xs text-muted-foreground'>
                          {template.code} · v{template.version}
                        </p>
                        {template.changeNote ? (
                          <p className='line-clamp-1 text-xs text-fg-tertiary'>
                            {template.changeNote}
                          </p>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className='text-xs text-muted-foreground'>
                        启用 {enabledSections.length}/{template.sections.length} 章
                      </p>
                      <p className='line-clamp-2 text-sm text-foreground'>
                        {enabledSections.length
                          ? enabledSections
                              .map((section) => reportSectionLabel(section.key))
                              .join(' / ')
                          : '全部章节已关闭'}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={statusMeta.variant}>
                        {statusMeta.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <p className='truncate text-sm text-foreground'>
                        {template.evidenceSource || '—'}
                      </p>
                      <p className='truncate text-xs text-muted-foreground'>
                        {template.evidenceRef || '未标注来源位置'}
                        {template.evidenceLevel
                          ? ` · 等级 ${template.evidenceLevel}`
                          : ''}
                      </p>
                    </TableCell>
                    <TableCell>
                      <DateTimeCell value={template.updatedAt} />
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canEdit && actions.canEdit ? (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(template)}
                          >
                            编辑
                          </Button>
                        ) : null}
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => {
                            setValidateTarget(template)
                            setViolations([])
                            validateMutation.mutate(template.id)
                          }}
                        >
                          结构校验
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button size='inline' variant='link' />}
                          >
                            <MoreHorizontal />
                            <span className='sr-only'>更多操作</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-36'>
                            {canAdd && actions.canSubmit ? (
                          <DropdownMenuItem
                            onClick={() =>
                              setConfirmTarget({ kind: 'submit', template })
                            }
                          >
                            提交审核
                          </DropdownMenuItem>
                        ) : null}
                            {canApprove && actions.canApprove ? (
                          <DropdownMenuItem
                            onClick={() => {
                              setApproveTarget(template)
                              setApproveNote('')
                            }}
                          >
                            审核通过
                          </DropdownMenuItem>
                        ) : null}
                            {canPublish && actions.canPublish ? (
                          <DropdownMenuItem
                            onClick={() =>
                              setConfirmTarget({ kind: 'publish', template })
                            }
                          >
                            发布
                          </DropdownMenuItem>
                        ) : null}
                            {canApprove && actions.canReject ? (
                          <DropdownMenuItem
                            onClick={() => {
                              setRejectTarget(template)
                              setRejectReason('')
                            }}
                          >
                            驳回
                          </DropdownMenuItem>
                        ) : null}
                            {canPublish && actions.canDisable ? (
                          <DropdownMenuItem
                            onClick={() =>
                              setConfirmTarget({ kind: 'disable', template })
                            }
                          >
                            停用
                          </DropdownMenuItem>
                        ) : null}
                            {canPublish && actions.canNewVersion ? (
                          <DropdownMenuItem
                            onClick={() =>
                              setConfirmTarget({
                                kind: 'new-version',
                                template,
                              })
                            }
                          >
                            创建新版本
                          </DropdownMenuItem>
                        ) : null}
                            {canRemove && actions.canDelete ? (
                          <DropdownMenuItem
                            variant='destructive'
                            onClick={() =>
                              setConfirmTarget({ kind: 'delete', template })
                            }
                          >
                            删除
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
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

      <ReportTemplateDialog
        open={dialogOpen}
        template={editing}
        onOpenChange={setDialogOpen}
      />

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title={confirmCopy.title}
        desc={
          confirmTarget ? (
            <span>
              {confirmCopy.desc}
              <br />
              <span className='text-foreground'>
                {confirmTarget.template.name} · v{confirmTarget.template.version}
              </span>
            </span>
          ) : (
            ''
          )
        }
        confirmText={confirmCopy.confirmText}
        destructive={confirmCopy.destructive}
        isLoading={confirmPending}
        onOpenChange={(open) => !open && !confirmPending && setConfirmTarget(null)}
        handleConfirm={() => {
          if (!confirmTarget) {
            return
          }
          if (confirmTarget.kind === 'delete') {
            deleteMutation.mutate(confirmTarget.template.id)
            return
          }
          workflowMutation.mutate({
            action: { type: confirmTarget.kind },
            id: confirmTarget.template.id,
          })
        }}
      />

      <Dialog
        open={Boolean(approveTarget)}
        onOpenChange={(open) => !open && setApproveTarget(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>审核通过</DialogTitle>
            <DialogDescription>
              {approveTarget ? `${approveTarget.name} · v${approveTarget.version}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-1.5'>
            <Label htmlFor='tpl-approve-note'>审核意见</Label>
            <Textarea
              id='tpl-approve-note'
              maxLength={2000}
              placeholder='选填'
              rows={3}
              value={approveNote}
              onChange={(event) => setApproveNote(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setApproveTarget(null)}>
              取消
            </Button>
            <Button
              disabled={workflowMutation.isPending}
              onClick={() => {
                if (!approveTarget) {
                  return
                }
                workflowMutation.mutate({
                  action: {
                    type: 'approve',
                    ...(approveNote.trim()
                      ? { approvalNote: approveNote.trim() }
                      : {}),
                  },
                  id: approveTarget.id,
                })
              }}
            >
              {workflowMutation.isPending ? <Loader2 className='animate-spin' /> : null}
              确认通过
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => !open && setRejectTarget(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>驳回模板</DialogTitle>
            <DialogDescription>
              {rejectTarget ? `${rejectTarget.name} · v${rejectTarget.version}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-1.5'>
            <Label htmlFor='tpl-reject-reason'>
              驳回原因 <span className='text-destructive'>*</span>
            </Label>
            <Textarea
              id='tpl-reject-reason'
              maxLength={2000}
              placeholder='必填，将反馈给提交人'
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
              disabled={workflowMutation.isPending}
              onClick={() => {
                const reason = rejectReason.trim()
                if (!reason) {
                  toast.warning('请填写驳回原因')
                  return
                }
                if (!rejectTarget) {
                  return
                }
                workflowMutation.mutate({
                  action: { rejectReason: reason, type: 'reject' },
                  id: rejectTarget.id,
                })
              }}
            >
              {workflowMutation.isPending ? <Loader2 className='animate-spin' /> : null}
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(validateTarget)}
        onOpenChange={(open) => !open && setValidateTarget(null)}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>结构校验结果</DialogTitle>
            <DialogDescription>
              {validateTarget ? validateTarget.name : ''}
            </DialogDescription>
          </DialogHeader>
          {validateMutation.isPending ? (
            <p className='text-sm text-muted-foreground'>正在校验章节配置…</p>
          ) : violations.length === 0 ? (
            <Alert>
              <AlertTitle>章节配置合法</AlertTitle>
              <AlertDescription>可以提交审核或发布。</AlertDescription>
            </Alert>
          ) : (
            <div className='grid gap-2'>
              <Alert variant='destructive'>
                <AlertTitle>发现 {violations.length} 项问题</AlertTitle>
                <AlertDescription>修正后再提交审核或发布。</AlertDescription>
              </Alert>
              <ul className='grid gap-1.5'>
                {violations.map((violation, index) => (
                  <li
                    key={`${violation.field}-${index}`}
                    className='rounded-md border border-input px-3 py-2 text-sm'
                  >
                    <span className='font-mono text-xs text-primary'>
                      {violation.field}
                    </span>
                    <span className='ml-2 text-foreground'>{violation.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant='outline' onClick={() => setValidateTarget(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

export default ReportTemplatesPage
