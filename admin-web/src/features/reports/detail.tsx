import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { format } from 'date-fns'
import {
  Copy,
  Download,
  Eye,
  Loader2,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  createShare,
  deleteReport,
  disableShare,
  fetchReportDownloadUrl,
  fetchReportDetail,
  fetchReportTypes,
  publishReport,
  regenerateReport,
} from '@/api/modules/reports'
import {
  approveTemplateReport,
  rejectTemplateReport,
  submitTemplateReportForReview,
} from '@/api/modules/report-center'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  ReportArtifactType,
  ReportDetailResult,
  ShareTargetType,
} from '@/types/report'
import { usePermissions } from '@/hooks/use-permissions'
import { useGoBack } from '@/hooks/use-go-back'
import {
  canApproveOrRejectReport,
  canPublishReport,
  canRegenerateReport,
  canSubmitReportReview,
  getReportTypeLabel,
  isReportInProgress,
  REPORT_ARTIFACT_LABELS,
  shareFullUrl,
  SHARE_STATE_META,
  shareState,
} from '@/lib/report'
import { formatBytes } from '@/lib/format-bytes'
import { useReportNavigate } from '@/features/reports/lib/navigation'
import { ReportPreviewDialog } from '@/features/reports/components/report-preview-dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'

type PendingKind = 'publish' | 'regenerate' | 'delete' | 'submit' | 'approve'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

function readableContent(value: unknown): string {
  if (value == null) {
    return '未提供'
  }
  if (Array.isArray(value)) {
    return value.map(readableContent).join('\n')
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key}：${readableContent(item)}`)
      .join('\n')
  }
  return String(value)
}

/** 报告详情：内容快照、来源资料、文件版本、分享记录与审核动作。 */
export function ReportDetailPage() {
  const params = useParams({ strict: false }) as { id?: string }
  const reportId = params.id ?? ''
  const { can } = usePermissions()
  const navigate = useReportNavigate()
  const queryClient = useQueryClient()

  const goBack = useGoBack(() => {
    void navigate({ to: '/reports/center' })
  })

  const [pending, setPending] = useState<PendingKind | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [shareOpen, setShareOpen] = useState(false)
  const [shareScope, setShareScope] = useState<ShareTargetType>('REPORT')
  const [shareArtifact, setShareArtifact] = useState<ReportArtifactType>('HTML')
  const [shareTitle, setShareTitle] = useState('')
  const [shareDays, setShareDays] = useState('30')
  const [shareMaxViews, setShareMaxViews] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewUrl, setPreviewUrl] = useState('')

  const detailQuery = useQuery({
    enabled: Boolean(reportId),
    queryFn: ({ signal }) => fetchReportDetail(reportId, signal),
    queryKey: ['report-detail', reportId],
    refetchInterval: (query) => {
      const status = query.state.data?.report?.status
      return status && isReportInProgress(status) ? 10_000 : false
    },
  })

  const typesQuery = useQuery({
    queryFn: ({ signal }) => fetchReportTypes(signal),
    queryKey: ['report-types'],
    staleTime: 5 * 60_000,
  })

  const detail: ReportDetailResult | undefined = detailQuery.data
  const report = detail?.report
  const typeCatalog = typesQuery.data?.items ?? []

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['report-detail', reportId] })
    await queryClient.invalidateQueries({ queryKey: ['platform-reports'] })
  }

  const actionMutation = useMutation({
    mutationFn: async (input: {
      kind: PendingKind
      reason?: string
    }) => {
      if (!report) {
        throw new Error('报告不存在')
      }
      switch (input.kind) {
        case 'publish':
          return publishReport(report.id)
        case 'regenerate':
          return regenerateReport(report.id)
        case 'delete':
          return deleteReport(report.id)
        case 'submit':
          return submitTemplateReportForReview(report.id)
        case 'approve':
          return approveTemplateReport(report.id)
        default:
          throw new Error('不支持的操作')
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      const message =
        result && typeof result === 'object' && 'message' in result
          ? String((result as { message?: string }).message ?? '操作成功')
          : '操作成功'
      toast.success(message)
      setPending(null)
      if (pending === 'delete') {
        await queryClient.invalidateQueries({ queryKey: ['platform-reports'] })
        void navigate({ to: '/reports/center' })
        return
      }
      await refresh()
    },
  })

  const rejectMutation = useMutation({
    mutationFn: async (reason: string) => {
      if (!report) {
        throw new Error('报告不存在')
      }
      return rejectTemplateReport(report.id, reason)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已驳回该报告')
      setRejectOpen(false)
      setRejectReason('')
      await refresh()
    },
  })

  const shareMutation = useMutation({
    mutationFn: async () => {
      if (!report) {
        throw new Error('报告不存在')
      }
      const days = Number(shareDays)
      const maxViews = Number(shareMaxViews)
      const isArtifact = shareScope === 'REPORT_ARTIFACT'
      const fallbackTitle = isArtifact
        ? `${getReportTypeLabel(report.reportType, typeCatalog)} · ${REPORT_ARTIFACT_LABELS[shareArtifact]} 文件`
        : undefined
      return createShare({
        ...(isArtifact ? { artifactType: shareArtifact } : {}),
        reportId: report.id,
        targetType: shareScope,
        title: shareTitle.trim() || fallbackTitle,
        ...(Number.isFinite(days) && days > 0
          ? { expiresAt: new Date(Date.now() + days * 86_400_000).toISOString() }
          : {}),
        ...(shareMaxViews.trim() && Number.isFinite(maxViews) && maxViews > 0
          ? { maxViews }
          : {}),
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setShareOpen(false)
      setShareScope('REPORT')
      setShareTitle('')
      setShareMaxViews('')
      await navigator.clipboard
        .writeText(shareFullUrl(result.url))
        .then(() => toast.success('分享链接已复制'))
        .catch(() => undefined)
      await refresh()
    },
  })

  const disableShareMutation = useMutation({
    mutationFn: (id: string) => disableShare(id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      await refresh()
    },
  })

  const downloadMutation = useMutation({
    mutationFn: async (type: ReportArtifactType) => {
      if (!report) {
        throw new Error('报告不存在')
      }
      return fetchReportDownloadUrl(report.id, type)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: ({ url }) => {
      window.open(url, '_blank', 'noopener')
    },
  })

  /** 先取 HTML 产物的预签名地址，再在弹窗内用 iframe 渲染；取地址失败退化为下载。 */
  const previewMutation = useMutation({
    mutationFn: async (type: ReportArtifactType) => {
      if (!report) {
        throw new Error('报告不存在')
      }
      return fetchReportDownloadUrl(report.id, type)
    },
    onError: () => {
      toast.warning('预览地址获取失败，已改为下载 HTML 文件')
      downloadMutation.mutate('HTML')
    },
    onSuccess: ({ url }) => {
      setPreviewUrl(url)
      setPreviewOpen(true)
    },
  })

  const contentEntries = useMemo(() => {
    const content = detail?.displayContent
    if (!content) {
      return { nested: [] as [string, unknown][], simple: [] as [string, unknown][] }
    }
    const entries = Object.entries(content)
    return {
      nested: entries.filter(
        ([, value]) => typeof value === 'object' && value !== null
      ),
      simple: entries.filter(
        ([, value]) =>
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean'
      ),
    }
  }, [detail])

  const artifactOptions = useMemo(
    () =>
      (detail?.availableFormats ?? []).map((type) => ({
        label: REPORT_ARTIFACT_LABELS[type],
        value: type,
      })),
    [detail]
  )

  const shareScopeOptions = useMemo(
    () => [
      { label: '整份报告', value: 'REPORT' },
      { label: '指定文件', value: 'REPORT_ARTIFACT' },
    ],
    []
  )

  const copyShare = (path: string) => {
    void navigator.clipboard
      .writeText(shareFullUrl(path))
      .then(() => toast.success('分享链接已复制'))
      .catch(() => toast.error('复制失败，请手动复制'))
  }

  /** 打开分享弹窗；指定格式时直接把范围与格式预填好。 */
  const openShare = (artifactType?: ReportArtifactType) => {
    setShareScope(artifactType ? 'REPORT_ARTIFACT' : 'REPORT')
    if (artifactType) {
      setShareArtifact(artifactType)
    }
    setShareOpen(true)
  }

  const pendingCopy = (() => {
    switch (pending) {
      case 'delete':
        return {
          confirmText: '删除',
          desc: '删除后报告及其发布状态会被移除，分享链接同时失效，且无法恢复。',
          destructive: true,
          title: '删除报告',
        }
      case 'publish':
        return {
          confirmText: '发布',
          desc: '发布后，拥有项目查看权限的用户即可访问该报告。',
          destructive: false,
          title: '发布报告',
        }
      case 'regenerate':
        return {
          confirmText: '重新生成',
          desc: '将重新加入生成队列，当前报告内容会被覆盖。',
          destructive: false,
          title: '重新生成报告',
        }
      case 'submit':
        return {
          confirmText: '提交审核',
          desc: '提交后进入审核队列，通过后才可发布。',
          destructive: false,
          title: '提交审核',
        }
      case 'approve':
        return {
          confirmText: '审核通过',
          desc: '通过后该报告可以发布。',
          destructive: false,
          title: '审核通过',
        }
      default:
        return { confirmText: '', desc: '', destructive: false, title: '' }
    }
  })()

  if (!reportId) {
    return (
      <Page>
        <Alert variant='destructive'>
          <AlertTitle>缺少报告编号</AlertTitle>
          <AlertDescription>请从报告列表重新进入。</AlertDescription>
        </Alert>
      </Page>
    )
  }

  return (
    <Page>
      <PageHeader
        breadcrumbTail={
          report
            ? getReportTypeLabel(report.reportType, typeCatalog)
            : undefined
        }
        back={{ label: '返回报告列表', onClick: goBack }}
        title={
          report ? getReportTypeLabel(report.reportType, typeCatalog) : '报告详情'
        }
        actions={
          report ? (
            <>
              {isReportInProgress(report.status) ? (
                <Badge variant='info' dot>
                  生成中，自动刷新
                </Badge>
              ) : null}
              {can(['system:report:generate']) &&
              canSubmitReportReview(report) ? (
                <Button variant='outline' onClick={() => setPending('submit')}>
                  提交审核
                </Button>
              ) : null}
              {can(['system:report:review']) &&
              canApproveOrRejectReport(report.status) ? (
                <>
                  <Button variant='outline' onClick={() => setPending('approve')}>
                    审核通过
                  </Button>
                  <Button variant='outline' onClick={() => setRejectOpen(true)}>
                    驳回
                  </Button>
                </>
              ) : null}
              {canPublishReport(report) ? (
                <Button onClick={() => setPending('publish')}>发布</Button>
              ) : null}
              {canRegenerateReport(report.status) ? (
                <Button variant='outline' onClick={() => setPending('regenerate')}>
                  <RotateCcw />
                  重试
                </Button>
              ) : null}
              {/* {detail?.artifacts?.some((item) => item.type === 'HTML') ? (
                <Button
                  disabled={previewMutation.isPending}
                  variant='outline'
                  onClick={() => previewMutation.mutate('HTML')}
                >
                  {previewMutation.isPending ? (
                    <Loader2 className='animate-spin' />
                  ) : (
                    <Eye />
                  )}
                  预览
                </Button>
              ) : null}
              {report.status === 'READY' || report.status === 'APPROVED' ? (
                <Button variant='outline' onClick={() => openShare()}>
                  <Share2 />
                  分享
                </Button>
              ) : null} */}
              <Button variant='outline' onClick={() => setPending('delete')}>
                <Trash2 />
                删除
              </Button>
            </>
          ) : null
        }
      />

      {detailQuery.isPending ? (
        <PageCard className='grid gap-3 p-5'>
          <Skeleton className='h-5 w-40' />
          <Skeleton className='h-24 w-full' />
          <Skeleton className='h-24 w-full' />
        </PageCard>
      ) : detailQuery.isError || !report ? (
        <PageCard>
          <Alert variant='destructive'>
            <AlertTitle>报告加载失败</AlertTitle>
            <AlertDescription>
              {errorMessage(detailQuery.error)}
            </AlertDescription>
          </Alert>
          <div className='px-5 pb-4'>
            <Button variant='outline' onClick={() => void detailQuery.refetch()}>
              重试
            </Button>
          </div>
        </PageCard>
      ) : (
        <div className='grid gap-4'>
          {report.status === 'FAILED' && report.errorMessage ? (
            <Alert variant='destructive'>
              <AlertTitle>生成失败</AlertTitle>
              <AlertDescription>{report.errorMessage}</AlertDescription>
            </Alert>
          ) : null}
          {report.status === 'REJECTED' && report.rejectReason ? (
            <Alert>
              <AlertTitle>审核驳回</AlertTitle>
              <AlertDescription>{report.rejectReason}</AlertDescription>
            </Alert>
          ) : null}

          <PageCard className='p-5'>
            <h2 className='text-base leading-6 font-semibold text-foreground'>
              报告信息
            </h2>
            <dl className='mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4'>
              <InfoItem
                label='报告类型'
                value={getReportTypeLabel(report.reportType, typeCatalog)}
              />
              <InfoItem
                label='所属项目'
                value={detail?.project?.name || '独立报告'}
                onAction={
                  detail?.project
                    ? () =>
                        void navigate({
                          params: { id: detail.project!.id },
                          to: '/project/$id',
                        })
                    : undefined
                }
              />
              <InfoItem label='模板版本' value={report.templateVersion || '—'} />
              <InfoItem label='生成人' value={detail?.creator?.name || '—'} />
              <InfoItem label='创建时间' value={formatDateTime(report.createdAt)} />
              <InfoItem
                label='最后更新'
                value={formatDateTime(report.updatedAt)}
              />
              <InfoItem
                label='发布时间'
                value={formatDateTime(report.publishedAt)}
              />
              <InfoItem
                label='可用格式'
                value={
                  detail?.availableFormats?.length
                    ? detail.availableFormats
                        .map((item) => REPORT_ARTIFACT_LABELS[item])
                        .join(' / ')
                    : '—'
                }
              />
            </dl>
            {report.errorMessage && report.status === 'FAILED' ? (
              <p className='mt-3 rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-sm text-destructive'>
                {report.errorMessage}
              </p>
            ) : null}
          </PageCard>

          {/* <PageCard className='p-5'>
            <h2 className='text-base leading-6 font-semibold text-foreground'>
              报告内容
            </h2>
            {contentEntries.simple.length === 0 &&
            contentEntries.nested.length === 0 ? (
              <p className='mt-3 text-sm text-muted-foreground'>
                该报告没有结构化内容，请通过文件版本查看正式产物。
              </p>
            ) : (
              <div className='mt-3 grid gap-4'>
                {contentEntries.simple.length > 0 ? (
                  <dl className='grid gap-x-6 gap-y-3 sm:grid-cols-2'>
                    {contentEntries.simple.map(([key, value]) => (
                      <div key={key} className='min-w-0'>
                        <dt className='text-xs text-muted-foreground'>{key}</dt>
                        <dd className='mt-0.5 text-sm break-words whitespace-pre-wrap text-foreground'>
                          {String(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {contentEntries.nested.map(([key, value]) => (
                  <details
                    key={key}
                    className='rounded-md border border-input bg-fill/40 px-3 py-2'
                  >
                    <summary className='cursor-pointer text-sm font-medium text-foreground'>
                      {key}
                    </summary>
                    <pre className='mt-2 max-h-72 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted-foreground'>
                      {readableContent(value)}
                    </pre>
                  </details>
                ))}
              </div>
            )}
          </PageCard> */}

          {/* <PageCard className='p-5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2 className='text-base leading-6 font-semibold text-foreground'>
                来源资料
              </h2>
              <span className='text-xs text-muted-foreground'>
                共 {detail?.sources.length ?? 0} 条
              </span>
            </div>
            {detail?.sources.length ? (
              <div className='mt-3 grid gap-3'>
                {detail.sources.map((source) => (
                  <div
                    key={source.id}
                    className='rounded-md border border-input px-3 py-2'
                  >
                    <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                      <Badge variant='outline'>来源 {source.sortOrder}</Badge>
                      <span>{formatDateTime(source.createdAt)}</span>
                      {source.snapshotMetadata?.model ? (
                        <span className='font-mono'>
                          {String(source.snapshotMetadata.model)}
                        </span>
                      ) : null}
                    </div>
                    <pre className='mt-2 max-h-56 overflow-auto font-sans text-sm whitespace-pre-wrap text-foreground'>
                      {source.snapshotContent}
                    </pre>
                  </div>
                ))}
              </div>
            ) : (
              <p className='mt-3 text-sm text-muted-foreground'>
                未单独附加对话素材，依据可在正文或导出文件中查看。
              </p>
            )}
          </PageCard> */}

          <PageCard className='p-5'>
            <h2 className='text-base leading-6 font-semibold text-foreground'>
              文件版本
            </h2>
            {detail?.artifacts?.length ? (
              <ul className='mt-3 grid gap-2'>
                {detail.artifacts.map((artifact) => (
                  <li
                    key={artifact.id}
                    className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-input px-3 py-2'
                  >
                    <div className='min-w-0'>
                      <p className='truncate text-sm font-medium text-foreground'>
                        {artifact.file.originalName}
                      </p>
                      <p className='text-xs text-muted-foreground'>
                        {REPORT_ARTIFACT_LABELS[artifact.type]} ·{' '}
                        {formatBytes(artifact.file.sizeBytes)} ·{' '}
                        {formatDateTime(artifact.createdAt)}
                      </p>
                    </div>
                    <div className='flex items-center gap-2'>
                      {artifact.type === 'HTML' ? (
                        <Button
                          disabled={previewMutation.isPending}
                          size='sm'
                          variant='outline'
                          onClick={() => previewMutation.mutate(artifact.type)}
                        >
                          <Eye />
                          预览
                        </Button>
                      ) : null}
                      <Button
                        disabled={downloadMutation.isPending}
                        size='sm'
                        variant='outline'
                        onClick={() => downloadMutation.mutate(artifact.type)}
                      >
                        {downloadMutation.isPending ? (
                          <Loader2 className='animate-spin' />
                        ) : (
                          <Download />
                        )}
                        下载
                      </Button>
                      {report.status === 'READY' ||
                      report.status === 'APPROVED' ? (
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => openShare(artifact.type)}
                        >
                          <Share2 />
                          分享
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className='mt-3 text-sm text-muted-foreground'>
                生成完成后会产出 HTML / Word / PDF 等文件。
              </p>
            )}
          </PageCard>

          <PageCard className='p-5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2 className='text-base leading-6 font-semibold text-foreground'>
                分享记录
              </h2>
              {report.status === 'READY' || report.status === 'APPROVED' ? (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => openShare()}
                >
                  <Share2 />
                  新建分享
                </Button>
              ) : null}
            </div>
            {detail?.shareLinks?.length ? (
              <ul className='mt-3 grid gap-2'>
                {detail.shareLinks.map((share) => {
                  const state = SHARE_STATE_META[shareState(share)]
                  const path = `/api/v1/public/shares/${share.token}`
                  return (
                    <li
                      key={share.id}
                      className='flex flex-wrap items-start justify-between gap-2 rounded-md border border-input px-3 py-2'
                    >
                      <div className='min-w-0'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='truncate text-sm font-medium text-foreground'>
                            {share.title}
                          </span>
                          <Badge variant={state.variant}>{state.label}</Badge>
                          {share.targetType === 'REPORT_ARTIFACT' ? (
                            <Badge variant='outline'>指定文件</Badge>
                          ) : (
                            <Badge variant='outline'>整份报告</Badge>
                          )}
                        </div>
                        <p className='mt-0.5 text-xs text-muted-foreground'>
                          访问 {share.viewCount} 次
                          {share.maxViews !== null
                            ? ` / 上限 ${share.maxViews}`
                            : ''}
                          {share.expiresAt
                            ? ` · 有效期至 ${formatDateTime(share.expiresAt)}`
                            : ' · 长期有效'}
                        </p>
                        <p className='truncate text-xs text-fg-tertiary'>
                          {shareFullUrl(path)}
                        </p>
                      </div>
                      <div className='flex items-center gap-2'>
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => copyShare(path)}
                        >
                          <Copy />
                          复制
                        </Button>
                        {share.enabled ? (
                          <Button
                            disabled={disableShareMutation.isPending}
                            size='sm'
                            variant='ghost'
                            onClick={() => disableShareMutation.mutate(share.id)}
                          >
                            禁用
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className='mt-3 text-sm text-muted-foreground'>
                暂无分享记录，可通过「分享」生成公开链接。
              </p>
            )}
          </PageCard>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pendingCopy.title}
        desc={pendingCopy.desc}
        confirmText={pendingCopy.confirmText}
        destructive={pendingCopy.destructive}
        isLoading={actionMutation.isPending}
        onOpenChange={(open) => !open && !actionMutation.isPending && setPending(null)}
        handleConfirm={() => {
          if (pending) {
            actionMutation.mutate({ kind: pending })
          }
        }}
      />

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>驳回报告</DialogTitle>
            <DialogDescription>驳回原因会展示给报告创建人。</DialogDescription>
          </DialogHeader>
          <div className='grid gap-2'>
            <Label htmlFor='report-reject-reason'>驳回原因</Label>
            <Textarea
              id='report-reject-reason'
              maxLength={500}
              placeholder='必填，说明需要修改的内容'
              rows={4}
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setRejectOpen(false)}>
              取消
            </Button>
            <Button
              disabled={rejectMutation.isPending}
              onClick={() => {
                const reason = rejectReason.trim()
                if (!reason) {
                  toast.warning('请填写驳回原因')
                  return
                }
                rejectMutation.mutate(reason)
              }}
            >
              {rejectMutation.isPending ? <Loader2 className='animate-spin' /> : null}
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>创建分享链接</DialogTitle>
            <DialogDescription>
              链接对外公开，任何拿到链接的人都能查看该报告。
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-1.5'>
              <Label>分享范围</Label>
              <Select
                items={shareScopeOptions}
                value={shareScope}
                onValueChange={(value) =>
                  setShareScope((value ?? 'REPORT') as ShareTargetType)
                }
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {shareScopeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className='text-xs text-muted-foreground'>
                {shareScope === 'REPORT'
                  ? '访问者可以查看整份报告的在线内容。'
                  : '访问者只会拿到选定格式的文件，不会看到其它格式。'}
              </p>
            </div>
            {shareScope === 'REPORT_ARTIFACT' ? (
              <div className='grid gap-1.5'>
                <Label>文件格式</Label>
                {artifactOptions.length ? (
                  <Select
                    items={artifactOptions}
                    value={shareArtifact}
                    onValueChange={(value) =>
                      setShareArtifact((value ?? 'HTML') as ReportArtifactType)
                    }
                  >
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {artifactOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className='text-xs text-muted-foreground'>
                    报告还没有产出文件，暂不能按格式分享。
                  </p>
                )}
              </div>
            ) : null}
            <div className='grid gap-1.5'>
              <Label htmlFor='report-share-title'>分享标题</Label>
              <Input
                id='report-share-title'
                maxLength={80}
                placeholder='默认使用报告标题'
                value={shareTitle}
                onChange={(event) => setShareTitle(event.target.value)}
              />
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='grid gap-1.5'>
                <Label htmlFor='report-share-days'>有效期（天）</Label>
                <Input
                  id='report-share-days'
                  inputMode='numeric'
                  placeholder='留空表示长期有效'
                  value={shareDays}
                  onChange={(event) => setShareDays(event.target.value)}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='report-share-views'>访问上限</Label>
                <Input
                  id='report-share-views'
                  inputMode='numeric'
                  placeholder='留空表示不限'
                  value={shareMaxViews}
                  onChange={(event) => setShareMaxViews(event.target.value)}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setShareOpen(false)}>
              取消
            </Button>
            <Button
              disabled={
                shareMutation.isPending ||
                (shareScope === 'REPORT_ARTIFACT' && artifactOptions.length === 0)
              }
              onClick={() => shareMutation.mutate()}
            >
              {shareMutation.isPending ? <Loader2 className='animate-spin' /> : null}
              创建并复制链接
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReportPreviewDialog
        loading={previewMutation.isPending}
        open={previewOpen}
        title={`${report ? getReportTypeLabel(report.reportType, typeCatalog) : '报告'}预览`}
        url={previewUrl}
        onOpenChange={(open) => {
          setPreviewOpen(open)
          if (!open) {
            setPreviewUrl('')
          }
        }}
        onRetry={() => previewMutation.mutate('HTML')}
      />
    </Page>
  )
}

function InfoItem({
  label,
  value,
  onAction,
}: {
  label: string
  value: string
  onAction?: () => void
}) {
  return (
    <div className='min-w-0'>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='mt-0.5 truncate text-sm text-foreground'>
        {onAction ? (
          <button
            className='truncate text-primary hover:underline'
            type='button'
            onClick={onAction}
          >
            {value}
          </button>
        ) : (
          value
        )}
      </dd>
    </div>
  )
}

export default ReportDetailPage
