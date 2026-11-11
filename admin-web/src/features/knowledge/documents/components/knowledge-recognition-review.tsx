import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  KnowledgeBatchConfirmResult,
  KnowledgePageListItem,
  KnowledgePageRecognition,
  PageRecognitionResult,
  PageRecognitionSystem,
} from '@/types/knowledge'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ScanText,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  batchConfirmVersionPages,
  confirmKnowledgePageRecognition,
  fetchKnowledgePageRecognition,
  fetchVersionPages,
  recognizeKnowledgePage,
  saveKnowledgePageRecognitionDraft,
} from '@/api/modules/knowledge'
import {
  formatKnowledgeDateTime,
  pageRecognitionMeta,
  recognitionResolvedCount,
} from '@/lib/knowledge'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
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
import { DataTableState } from '@/components/data-table/data-table-state'
import { PageCard } from '@/components/layout/page'
import { KnowledgePageImage } from './knowledge-page-image'
import { RecognitionMappingSection } from './recognition-mapping-section'
import {
  RecognitionStructureEditor,
  RecognitionStructureTable,
} from './knowledge-recognition-structure'

const LIST_PAGE_SIZE = 100
const PANEL_MIN = 320
const PANEL_MAX = 720
const PANEL_DEFAULT = 480
/** 一键识别并发上限：后端按页入队，逐页等待会让百页资料排很久 */
const RECOGNIZE_CONCURRENCY = 3

type StatusFilter = 'all' | 'review' | 'failed' | 'pending' | 'confirmed'

const FILTER_ITEMS: { label: string; value: StatusFilter }[] = [
  { label: '全部页面', value: 'all' },
  { label: '待核对', value: 'review' },
  { label: '识别失败', value: 'failed' },
  { label: '待识别', value: 'pending' },
  { label: '已确认', value: 'confirmed' },
]

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function matchFilter(
  page: KnowledgePageListItem,
  filter: StatusFilter
): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'review') {
    return page.recognitionStatus === 'REVIEW_REQUIRED'
  }
  if (filter === 'failed') {
    return page.recognitionStatus === 'FAILED'
  }
  if (filter === 'confirmed') {
    return page.recognitionStatus === 'CONFIRMED'
  }
  return (
    page.recognitionStatus === 'PENDING' ||
    page.recognitionStatus === 'PROCESSING' ||
    page.recognitionStatus === null
  )
}

export interface KnowledgeRecognitionReviewProps {
  versionId: string | null
  enabled: boolean
  versionEditable: boolean
  published: boolean
  canConfirm: boolean
  canRecognize: boolean
  focusPhysicalPageNumber: number | null
  onRefresh: () => void
}

/**
 * 核对识别工作台：页码栏 + 原图 + 可调宽的信息面板。
 *
 * 三条不改的规则：
 * - 识别状态与「能不能确认」都由后端给，前端只按 REVIEW_REQUIRED 开放确认；
 * - 已发布版本只读，修改必须派生新草稿；
 * - 批量确认与批量识别要分别展示成功 / 失败 / 跳过，不能只看 HTTP 200。
 */
export function KnowledgeRecognitionReview({
  versionId,
  enabled,
  versionEditable,
  published,
  canConfirm,
  canRecognize,
  focusPhysicalPageNumber,
  onRefresh,
}: KnowledgeRecognitionReviewProps) {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [railOpen, setRailOpen] = useState(true)
  const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [structured, setStructured] = useState<PageRecognitionResult | null>(
    null
  )
  const [systems, setSystems] = useState<PageRecognitionSystem[]>([])
  const [contentMode, setContentMode] = useState<'structure' | 'text'>(
    'structure'
  )
  const [viewerOpen, setViewerOpen] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [batchResult, setBatchResult] =
    useState<KnowledgeBatchConfirmResult | null>(null)
  const [recognizing, setRecognizing] = useState(false)
  const [recognizeProgress, setRecognizeProgress] = useState(0)
  const abortRef = useRef(false)

  useEffect(() => {
    return () => {
      abortRef.current = true
    }
  }, [])

  // 面板宽度上限跟随窗口：窄屏不把原图挤到看不清。
  // 只记录视口宽度、按需收敛展示宽度，不把用户拖出来的宽度永久压小。
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const panelLimit = Math.max(
    PANEL_MIN,
    Math.min(PANEL_MAX, viewportWidth * 0.4)
  )
  const effectivePanelWidth = Math.min(panelWidth, panelLimit)

  const pagesQuery = useQuery({
    enabled: enabled && Boolean(versionId),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchVersionPages(versionId as string, 1, LIST_PAGE_SIZE, signal),
    queryKey: ['knowledge-pages', versionId, 1, LIST_PAGE_SIZE],
    refetchInterval: 8000,
  })

  const allPages = useMemo(
    () => pagesQuery.data?.items ?? [],
    [pagesQuery.data]
  )
  const summary = pagesQuery.data?.pageRecognitionSummary ?? null
  const filteredPages = useMemo(
    () => allPages.filter((page) => matchFilter(page, statusFilter)),
    [allPages, statusFilter]
  )

  const focused = useMemo(() => {
    if (focusPhysicalPageNumber == null) {
      return null
    }
    return (
      allPages.find(
        (page) => page.physicalPageNumber === focusPhysicalPageNumber
      ) ?? null
    )
  }, [allPages, focusPhysicalPageNumber])

  const selectedPage =
    filteredPages.find((page) => page.id === selectedId) ??
    focused ??
    filteredPages[0] ??
    null
  const selectedIndex = selectedPage
    ? filteredPages.findIndex((page) => page.id === selectedPage.id)
    : -1

  const recognitionQuery = useQuery({
    enabled: Boolean(selectedPage?.id),
    queryFn: ({ signal }) =>
      fetchKnowledgePageRecognition(selectedPage?.id as string, signal),
    queryKey: ['knowledge-recognition', selectedPage?.id],
    refetchInterval: (query) =>
      query.state.data?.recognitionStatus === 'PROCESSING' ||
      query.state.data?.recognitionStatus === 'PENDING'
        ? 4000
        : false,
  })

  /**
   * pageLabel 在导入时会用物理页号兜底（source=FALLBACK）。
   * 那种值不是图集上印的「页次」，直接展示会让人以为已经填对，所以这里单独识别出来。
   */
  const pageLabelIsFallback = Boolean(
    selectedPage &&
      selectedPage.pageLabelSource === 'FALLBACK' &&
      !selectedPage.pageLabelVerified
  )

  const recognition: KnowledgePageRecognition | undefined =
    recognitionQuery.data
  const current: KnowledgePageRecognition | null =
    recognition && recognition.pageId === selectedPage?.id ? recognition : null

  // 选中页切换时把后端值同步进本地输入（用「已同步 id」代替 effect）
  const [syncedId, setSyncedId] = useState<string | null>(null)
  if (current && syncedId !== current.pageId) {
    const draft = current.draftStructuredData ?? current.structuredData ?? null
    setSyncedId(current.pageId)
    setLabel(pageLabelIsFallback ? '' : (current.pageLabel ?? ''))
    setTitle(current.pageTitle ?? '')
    setText(current.parsedText ?? draft?.fullText ?? '')
    setStructured(draft)
    setSystems(draft?.systems ?? [])
    setContentMode(draft?.systems?.length ? 'structure' : 'text')
  }

  const layerCount = systems.reduce(
    (total, system) => total + (system.layers?.length ?? 0),
    0
  )
  const optionCount = systems.reduce(
    (total, system) => total + (system.options?.length ?? 0),
    0
  )

  const progressPercent =
    summary && summary.total > 0
      ? Math.round((summary.confirmed / summary.total) * 100)
      : 0

  const reviewableIds = useMemo(
    () =>
      allPages
        .filter((page) => page.recognitionStatus === 'REVIEW_REQUIRED')
        .map((page) => page.id),
    [allPages]
  )

  const recognizeTargets = useMemo(
    () =>
      allPages.filter(
        (page) =>
          page.pageImageUrl &&
          (page.recognitionStatus === 'FAILED' ||
            page.recognitionStatus === null ||
            page.recognitionStatus === 'PENDING')
      ),
    [allPages]
  )

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['knowledge-pages'] })
    await queryClient.invalidateQueries({ queryKey: ['knowledge-recognition'] })
    await queryClient.invalidateQueries({ queryKey: ['knowledge-workspace'] })
    onRefresh()
  }

  const buildStructured = (
    nextSystems: PageRecognitionSystem[]
  ): PageRecognitionResult | undefined => {
    if (!structured && nextSystems.length === 0) {
      return undefined
    }
    const base: PageRecognitionResult = structured ?? {
      fullText: text,
      systems: [],
      schemaVersion: 2,
    }
    return {
      ...base,
      pageLabel: label.trim() || null,
      pageTitle: title.trim() || null,
      fullText: text,
      systems: nextSystems,
    }
  }

  const saveMutation = useMutation({
    mutationFn: (input?: { systems?: PageRecognitionSystem[] }) => {
      if (!selectedPage) {
        throw new Error('请选择页面')
      }
      const structuredData = buildStructured(input?.systems ?? systems)
      return saveKnowledgePageRecognitionDraft(selectedPage.id, {
        pageLabel: label.trim() || null,
        pageTitle: title.trim() || null,
        parsedText: text,
        ...(structuredData ? { structuredData } : {}),
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      // 后端会按 v2 证据规则留空缺少原文数字的字段，保存后必须回读后端结果
      const warnings = result.recognition?.recognitionWarnings ?? []
      if (warnings.length > 0) {
        toast.warning('草稿已保存，部分数值缺少原文证据已被留空，请核对告警')
      } else {
        toast.success('识别草稿已保存')
      }
      // 后端会按证据规则改写草稿（留空/补告警），直接用返回值覆盖本地编辑态
      const saved = result.recognition
      if (saved) {
        const draft = saved.draftStructuredData ?? saved.structuredData ?? null
        setStructured(draft)
        setSystems(draft?.systems ?? [])
        setText(saved.parsedText ?? draft?.fullText ?? '')
        setLabel(saved.pageLabel ?? '')
        setTitle(saved.pageTitle ?? '')
        setSyncedId(saved.pageId)
        queryClient.setQueryData(['knowledge-recognition', saved.pageId], saved)
      }
      await refresh()
    },
  })

  const confirmMutation = useMutation({
    mutationFn: (input: { pageId: string; advance: boolean }) =>
      confirmKnowledgePageRecognition(input.pageId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result, input) => {
      toast.success(result.message || '已确认')
      if (input.advance) {
        const next = filteredPages[selectedIndex + 1]
        if (next) {
          setSelectedId(next.id)
        }
      }
      setSyncedId(null)
      await refresh()
    },
  })

  const recognizeMutation = useMutation({
    mutationFn: (pageId: string) => recognizeKnowledgePage(pageId, true),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message || '已提交重新识别')
      setSyncedId(null)
      await refresh()
    },
  })

  const batchMutation = useMutation({
    mutationFn: (mode: 'safe' | 'all') => {
      if (!versionId) {
        throw new Error('缺少版本信息')
      }
      return mode === 'safe'
        ? batchConfirmVersionPages(versionId, { confirmSafeOnly: true })
        : batchConfirmVersionPages(versionId, { pageIds: reviewableIds })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      // 后端三段落可能缺省，先归一化再展示，避免单页异常把整块工作台打挂
      const normalized: KnowledgeBatchConfirmResult = {
        failed: result?.failed ?? [],
        skipped: result?.skipped ?? [],
        success: result?.success ?? [],
      }
      setBatchResult(normalized)
      if (normalized.failed.length === 0 && normalized.skipped.length === 0) {
        toast.success(`已确认 ${normalized.success.length} 页`)
      } else {
        toast.warning(
          `已确认 ${normalized.success.length} 页，失败 ${normalized.failed.length} 页，跳过 ${normalized.skipped.length} 页`
        )
      }
      setSyncedId(null)
      await refresh()
    },
  })

  const step = (offset: number) => {
    const next = filteredPages[selectedIndex + offset]
    if (next) {
      setSelectedId(next.id)
      setSyncedId(null)
    }
  }

  const recognizeBatch = async () => {
    abortRef.current = false
    setRecognizing(true)
    setRecognizeProgress(0)
    const targets = [...recognizeTargets]
    let submitted = 0
    const failures: string[] = []

    for (
      let index = 0;
      index < targets.length;
      index += RECOGNIZE_CONCURRENCY
    ) {
      if (abortRef.current) {
        break
      }
      const chunk = targets.slice(index, index + RECOGNIZE_CONCURRENCY)
      const results = await Promise.allSettled(
        chunk.map((page) => recognizeKnowledgePage(page.id, false))
      )
      results.forEach((result, offset) => {
        if (result.status === 'fulfilled') {
          submitted += 1
        } else {
          const page = chunk[offset]
          failures.push(
            `文件第 ${page?.physicalPageNumber ?? '?'} 页：${errorMessage(result.reason)}`
          )
        }
      })
      setRecognizeProgress(Math.min(index + chunk.length, targets.length))
    }

    setRecognizing(false)
    if (failures.length > 0) {
      toast.warning(
        `已提交 ${submitted}/${targets.length} 页识别，${failures.length} 页提交失败`
      )
    } else if (submitted > 0) {
      toast.success(`已提交 ${submitted} 页识别，完成后仍需逐页核对`)
    }
    await refresh()
  }

  const startPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = effectivePanelWidth
    const move = (moveEvent: PointerEvent) => {
      const next = startWidth - (moveEvent.clientX - startX)
      setPanelWidth(Math.min(panelLimit, Math.max(PANEL_MIN, next)))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  if (!versionId) {
    return (
      <PageCard className='p-6 text-sm text-muted-foreground'>
        当前还没有版本，无法核对识别结果。
      </PageCard>
    )
  }

  const busy =
    current?.recognitionStatus === 'PENDING' ||
    current?.recognitionStatus === 'PROCESSING'
  const canEditPage = versionEditable && current?.versionEditable !== false
  const canConfirmCurrent =
    canConfirm &&
    canEditPage &&
    Boolean(selectedPage) &&
    current?.recognitionStatus === 'REVIEW_REQUIRED'
  const issueCount =
    (current?.reviewIssues?.length ?? 0) +
    (current?.recognitionWarnings?.length ?? 0) +
    (current?.imageWarnings?.length ?? 0)

  return (
    <div className='grid gap-3'>
      <PageCard className='flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3'>
        <div className='min-w-0'>
          <h2 className='text-sm font-semibold'>核对识别结果</h2>
          <p className='mt-0.5 text-xs text-muted-foreground'>
            对照原图核对文字与热工信息，确认后才用于问答检索。
          </p>
        </div>

        <div className='flex min-w-0 flex-1 items-center gap-3'>
          <div className='h-1.5 w-full max-w-52 overflow-hidden rounded-full bg-muted'>
            <div
              className='h-full rounded-full bg-emerald-500 transition-[width] duration-300'
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground'>
            <span>
              已确认{' '}
              <span className='font-semibold text-emerald-600 tabular-nums dark:text-emerald-400'>
                {summary?.confirmed ?? 0}
              </span>{' '}
              / {summary?.total ?? 0}
            </span>
            {(summary?.reviewRequired ?? 0) > 0 && (
              <span>
                待核对{' '}
                <span className='font-semibold text-amber-600 tabular-nums'>
                  {summary?.reviewRequired}
                </span>
              </span>
            )}
            {(summary?.failed ?? 0) > 0 && (
              <span>
                失败{' '}
                <span className='font-semibold text-destructive tabular-nums'>
                  {summary?.failed}
                </span>
              </span>
            )}
            {summary && (
              <span>
                已出结果 {recognitionResolvedCount(summary)} / {summary.total}
              </span>
            )}
          </div>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          {canRecognize && versionEditable && (
            <Button
              disabled={recognizing || recognizeTargets.length === 0}
              size='sm'
              variant='outline'
              onClick={() => void recognizeBatch()}
            >
              <ScanText />
              {recognizing
                ? `提交中 ${recognizeProgress}/${recognizeTargets.length}`
                : `一键识别（${recognizeTargets.length} 页）`}
            </Button>
          )}
          {canConfirm && versionEditable && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    disabled={
                      batchMutation.isPending || reviewableIds.length === 0
                    }
                    size='sm'
                    variant='outline'
                  />
                }
              >
                {batchMutation.isPending ? '正在确认…' : '批量确认'}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-56'>
                <DropdownMenuItem onClick={() => batchMutation.mutate('safe')}>
                  确认无风险页
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => batchMutation.mutate('all')}>
                  确认全部待核对页（{reviewableIds.length}）
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </PageCard>

      {batchResult && (
        <PageCard className='border-info-border bg-info-bg px-4 py-3'>
          <div className='flex items-start justify-between gap-3'>
            <div className='min-w-0'>
              <p className='text-sm font-medium'>
                批量确认完成：成功 {batchResult.success.length} 页 · 失败{' '}
                {batchResult.failed.length} 页 · 跳过{' '}
                {batchResult.skipped.length} 页
              </p>
              {(batchResult.failed.length > 0 ||
                batchResult.skipped.length > 0) && (
                <ul className='mt-2 max-h-28 overflow-y-auto text-xs leading-5'>
                  {[...batchResult.failed, ...batchResult.skipped].map(
                    (item) => (
                      <li key={item.pageId}>
                        文件第{' '}
                        {allPages.find((page) => page.id === item.pageId)
                          ?.physicalPageNumber ?? '—'}{' '}
                        页：{item.reason}
                      </li>
                    )
                  )}
                </ul>
              )}
              <div className='mt-2 flex flex-wrap gap-2'>
                {batchResult.failed.length > 0 && (
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => {
                      setStatusFilter('failed')
                      setBatchResult(null)
                    }}
                  >
                    查看失败页面
                  </Button>
                )}
                {batchResult.skipped.length > 0 && (
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => {
                      setStatusFilter('review')
                      setBatchResult(null)
                    }}
                  >
                    只看待核对
                  </Button>
                )}
              </div>
            </div>
            <Button
              className='size-7'
              size='icon'
              variant='ghost'
              onClick={() => setBatchResult(null)}
            >
              <X />
              <span className='sr-only'>关闭</span>
            </Button>
          </div>
        </PageCard>
      )}

      {published && (
        <p className='rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-amber-700 dark:text-amber-400'>
          当前知识版本已发布，如需修改识别结果，请先创建新版本。
        </p>
      )}

      {pagesQuery.isError ? (
        <PageCard className='p-6'>
          <DataTableState
            variant='error'
            colSpan={1}
            onRetry={() => void pagesQuery.refetch()}
          />
        </PageCard>
      ) : allPages.length === 0 ? (
        <PageCard className='p-6 text-sm text-muted-foreground'>
          {pagesQuery.isPending ? '正在加载页面…' : '该版本还没有页面。'}
        </PageCard>
      ) : (
        <PageCard className='overflow-hidden'>
          <div
            className='flex min-h-0 flex-col xl:h-(--workbench-height) xl:flex-row'
            style={
              { '--review-panel': `${effectivePanelWidth}px` } as CSSProperties
            }
          >
            {railOpen && (
              <div className='hidden w-56 shrink-0 flex-col border-e border-split 2xl:flex 2xl:min-h-0'>
                <div className='shrink-0 border-b border-split p-2'>
                  <Select
                    items={FILTER_ITEMS}
                    value={statusFilter}
                    onValueChange={(value) => {
                      setStatusFilter((value ?? 'all') as StatusFilter)
                      setSelectedId(null)
                    }}
                  >
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FILTER_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className='mt-1.5 px-1 text-xs text-muted-foreground'>
                    {filteredPages.length} / {allPages.length} 页
                  </p>
                </div>

                <ul className='min-h-0 flex-1 overflow-y-auto p-1.5'>
                  {filteredPages.length === 0 ? (
                    <li className='px-2 py-4 text-xs text-muted-foreground'>
                      没有符合条件的页面
                    </li>
                  ) : (
                    filteredPages.map((page) => {
                      const meta = pageRecognitionMeta(page.recognitionStatus)
                      const selected = page.id === selectedPage?.id
                      return (
                        <li key={page.id} className='mb-1'>
                          <button
                            className={cn(
                              'flex w-full items-start gap-2 rounded-md border px-1.5 py-1.5 text-left transition-colors',
                              selected
                                ? 'border-primary/50 bg-primary/5'
                                : 'border-transparent hover:bg-fill'
                            )}
                            type='button'
                            onClick={() => {
                              setSelectedId(page.id)
                              setSyncedId(null)
                            }}
                          >
                            <span className='grid h-12 w-9 shrink-0 place-items-center overflow-hidden rounded-xs border border-split bg-muted/40'>
                              {page.pageImageUrl ? (
                                <img
                                  alt=''
                                  className='h-full w-full object-contain'
                                  loading='lazy'
                                  src={page.pageImageUrl}
                                />
                              ) : (
                                <span className='text-xs text-muted-foreground'>
                                  无图
                                </span>
                              )}
                            </span>
                            <span className='min-w-0 flex-1'>
                              <span className='flex items-center justify-between gap-1'>
                                <span className='text-xs font-medium'>
                                  第 {page.physicalPageNumber} 页
                                </span>
                                <span
                                  className={cn(
                                    'size-1.5 shrink-0 rounded-full',
                                    page.recognitionStatus === 'CONFIRMED'
                                      ? 'bg-emerald-500'
                                      : page.recognitionStatus ===
                                          'REVIEW_REQUIRED'
                                        ? 'bg-amber-500'
                                        : page.recognitionStatus === 'FAILED'
                                          ? 'bg-destructive'
                                          : 'bg-muted-foreground/40'
                                  )}
                                />
                              </span>
                              <span className='mt-0.5 block truncate text-xs text-muted-foreground'>
                                页码 {page.pageLabel ?? '—'}
                              </span>
                              <span className='block truncate text-xs text-muted-foreground'>
                                {meta.label}
                              </span>
                            </span>
                          </button>
                        </li>
                      )
                    })
                  )}
                </ul>
              </div>
            )}

            <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
              <div className='flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-split px-3 py-2'>
                <div className='flex min-w-0 items-center gap-2'>
                  <Button
                    className='hidden 2xl:inline-flex'
                    size='icon'
                    variant='ghost'
                    onClick={() => setRailOpen((value) => !value)}
                  >
                    {railOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                    <span className='sr-only'>
                      {railOpen ? '收起页码栏' : '展开页码栏'}
                    </span>
                  </Button>
                  <span className='truncate text-sm font-medium'>
                    第 {selectedPage?.physicalPageNumber} 页
                  </span>
                  <Badge
                    dot
                    variant={
                      pageRecognitionMeta(selectedPage?.recognitionStatus).tone
                    }
                  >
                    {pageRecognitionMeta(selectedPage?.recognitionStatus).label}
                  </Badge>
                  <Select
                    items={filteredPages.map((item) => ({
                      label: `第 ${item.physicalPageNumber} 页 · ${pageRecognitionMeta(item.recognitionStatus).label}`,
                      value: item.id,
                    }))}
                    value={selectedPage?.id ?? null}
                    onValueChange={(value) => {
                      setSelectedId(value)
                      setSyncedId(null)
                    }}
                  >
                    <SelectTrigger className='h-7 w-40 2xl:hidden'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {filteredPages.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          第 {item.physicalPageNumber} 页 ·{' '}
                          {pageRecognitionMeta(item.recognitionStatus).label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='flex shrink-0 items-center gap-1'>
                  <Button
                    disabled={selectedIndex <= 0}
                    size='sm'
                    variant='ghost'
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft />
                    上一页
                  </Button>
                  <Button
                    disabled={
                      selectedIndex < 0 ||
                      selectedIndex >= filteredPages.length - 1
                    }
                    size='sm'
                    variant='ghost'
                    onClick={() => step(1)}
                  >
                    下一页
                    <ChevronRight />
                  </Button>
                </div>
              </div>

              <div className='flex min-h-72 flex-1 flex-col p-3 xl:min-h-0'>
                <KnowledgePageImage
                  alt={`第 ${selectedPage?.pageLabel ?? selectedPage?.physicalPageNumber} 页原图`}
                  className='h-full'
                  emptyText='该页没有可展示的原图'
                  expandLabel='全屏'
                  src={current?.pageImageUrl ?? selectedPage?.pageImageUrl}
                  onExpand={() => setViewerOpen(true)}
                />
              </div>
            </div>

            <div
              aria-label='调整信息面板宽度'
              aria-orientation='vertical'
              aria-valuemax={panelLimit}
              aria-valuemin={PANEL_MIN}
              aria-valuenow={Math.round(effectivePanelWidth)}
              className='hidden w-1.5 shrink-0 cursor-col-resize bg-split/60 transition-colors hover:bg-primary/30 xl:block'
              role='separator'
              tabIndex={0}
              onDoubleClick={() => setPanelWidth(PANEL_DEFAULT)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') {
                  setPanelWidth(
                    Math.min(
                      panelLimit,
                      Math.max(PANEL_MIN, effectivePanelWidth) + 24
                    )
                  )
                } else if (event.key === 'ArrowRight') {
                  setPanelWidth(Math.max(PANEL_MIN, effectivePanelWidth - 24))
                }
              }}
              onPointerDown={startPanelDrag}
            />

            <div className='flex max-h-[70svh] w-full shrink-0 flex-col border-t border-split xl:max-h-none xl:min-h-0 xl:w-(--review-panel) xl:border-s xl:border-t-0'>
              <div className='shrink-0 border-b border-split px-4 py-2.5'>
                <p className='text-xs text-muted-foreground'>
                  上次人工确认：
                  {current?.confirmedAt
                    ? formatKnowledgeDateTime(current.confirmedAt)
                    : '—'}
                </p>
                <p className='mt-1 text-sm font-medium'>
                  文件页序 {selectedPage?.physicalPageNumber ?? '—'}
                  <span className='ms-2 text-xs font-normal text-muted-foreground'>
                    资料页码{' '}
                    {pageLabelIsFallback
                      ? '未识别（请按图集页次填写）'
                      : (current?.pageLabel ?? selectedPage?.pageLabel ?? '—')}
                  </span>
                </p>
              </div>

              <div
                aria-label='页面识别信息'
                className='min-h-0 flex-1 overflow-y-auto px-4 py-3'
              >
                {current?.reviewIssues?.length ? (
                  <p className='mb-3 rounded-md border border-warning-border bg-warning-bg px-2 py-1.5 text-xs leading-5 text-amber-700 dark:text-amber-400'>
                    {current.reviewIssues.join('；')}
                  </p>
                ) : null}
                {current?.lastRecognitionError ? (
                  <p className='mb-3 rounded-md border border-destructive-border bg-destructive-bg px-2 py-1.5 text-xs leading-5 break-words text-destructive'>
                    {current.lastRecognitionError}
                  </p>
                ) : null}
                {busy && (
                  <p className='mb-3 text-xs text-primary'>
                    系统正在识别该页，结果出来后会自动刷新。
                  </p>
                )}

                <div className='grid gap-3'>
                  <div className='grid gap-1.5'>
                    <Label htmlFor='review-page-label'>资料页码</Label>
                    <Input
                      disabled={!canEditPage}
                      id='review-page-label'
                      placeholder='图集上印的页次，例如：21'
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  </div>
                  <div className='grid gap-1.5'>
                    <Label htmlFor='review-page-title'>页面标题</Label>
                    <Input
                      disabled={!canEditPage}
                      id='review-page-title'
                      placeholder='例如：4.2 抗压强度'
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                    />
                  </div>
                  <div className='grid gap-2'>
                    <div className='flex flex-wrap items-center justify-between gap-x-2 gap-y-1'>
                      <div className='flex items-center gap-2'>
                        <Label>页面内容</Label>
                        <span className='text-xs text-muted-foreground tabular-nums'>
                          构造 {systems.length} · 材料 {layerCount} · 档位{' '}
                          {optionCount}
                        </span>
                      </div>
                      <div className='flex items-center gap-1'>
                        <div className='inline-flex rounded-sm border border-split bg-muted/40 p-0.5'>
                          <button
                            className={cn(
                              'rounded-[3px] px-2 py-0.5 text-xs transition-colors',
                              contentMode === 'structure'
                                ? 'bg-background font-medium text-foreground shadow-card'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                            type='button'
                            onClick={() => setContentMode('structure')}
                          >
                            构造表
                          </button>
                          <button
                            className={cn(
                              'rounded-[3px] px-2 py-0.5 text-xs transition-colors',
                              contentMode === 'text'
                                ? 'bg-background font-medium text-foreground shadow-card'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                            type='button'
                            onClick={() => setContentMode('text')}
                          >
                            原文 {text.length}
                          </button>
                        </div>
                      </div>
                    </div>

                    {contentMode === 'structure' ? (
                      <>
                        <div className='grid gap-2'>
                          {systems.length === 0 ? (
                            <p className='text-xs text-muted-foreground'>这一页还没有识别出构造产品。</p>
                          ) : systems.map((system, index) => (
                            <div className='grid gap-2 rounded-md border border-split p-3' key={`${system.constructionCode ?? 'product'}-${index}`}>
                              <p className='text-xs font-medium'>
                                {system.constructionCode || system.systemName || `产品 ${index + 1}`}
                              </p>
                              <div className='grid gap-1.5'>
                                <Label>计算方式</Label>
                                <Select
                                  disabled={!canEditPage}
                                  items={[
                                    { label: '未设置', value: 'none' },
                                    { label: '当量', value: 'EQUIVALENT' },
                                    { label: '分层', value: 'LAYERED' },
                                  ]}
                                  value={system.calculationMode ?? 'none'}
                                  onValueChange={(value) => {
                                    const calculationMode = value === 'EQUIVALENT' || value === 'LAYERED' ? value : null
                                    setSystems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, calculationMode } : item))
                                  }}
                                >
                                  <SelectTrigger className='w-full'><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value='none'>未设置</SelectItem>
                                    <SelectItem value='EQUIVALENT'>当量</SelectItem>
                                    <SelectItem value='LAYERED'>分层</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className='grid gap-1.5'>
                                <Label>优先推荐</Label>
                                <Input
                                  disabled={!canEditPage}
                                  inputMode='numeric'
                                  placeholder='0 起，数字越大越优先'
                                  value={system.recommendPriority ?? ''}
                                  onChange={(event) => {
                                    const raw = event.target.value
                                    if (raw !== '' && !/^\d+$/.test(raw)) return
                                    setSystems((current) => current.map((item, itemIndex) => itemIndex === index
                                      ? { ...item, recommendPriority: raw === '' ? null : Number(raw) }
                                      : item))
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                          {!canEditPage ? (
                            <p className='text-xs text-muted-foreground'>当前版本已发布。要改这一条产品的算法或优先推荐，请先创建新版本。</p>
                          ) : (
                            <p className='text-xs text-muted-foreground'>改完后点下方「保存草稿」。当量和分层各占一条产品记录。</p>
                          )}
                        </div>
                        <RecognitionStructureTable
                          notes={structured?.notes}
                          systems={systems}
                        />
                        <p className='text-xs leading-5 text-muted-foreground'>
                          表格只展示后端识别草稿，缺失即留空；材料行与厚度档位在下方表单中修改后保存草稿。
                        </p>
                      </>
                    ) : (
                      <Textarea
                        className='min-h-52 leading-6'
                        disabled={!canEditPage}
                        id='review-page-text'
                        placeholder='按原图核对后修正文字'
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                      />
                    )}
                  </div>

                  {canEditPage ? (
                    <div className='mt-4 grid gap-2 border-t border-split pt-3'>
                      <div className='flex items-center justify-between gap-2'>
                        <p className='text-sm font-medium'>识别数据表单</p>
                        <span className='text-[11px] text-muted-foreground'>
                          改完点下方「保存草稿」
                        </span>
                      </div>
                      <RecognitionStructureEditor
                        disabled={saveMutation.isPending}
                        systems={systems}
                        onChange={setSystems}
                      />
                      <RecognitionMappingSection
                        disabled={saveMutation.isPending}
                        systems={systems}
                        onChange={setSystems}
                      />
                    </div>
                  ) : null}
                </div>

                <Collapsible
                  className='mt-3 border-t border-split pt-3'
                  open={diagnosticsOpen}
                  onOpenChange={setDiagnosticsOpen}
                >
                  <CollapsibleTrigger
                    render={<Button size='sm' variant='ghost' />}
                  >
                    <CircleAlert
                      className={cn(issueCount > 0 && 'text-amber-600')}
                    />
                    识别诊断
                    {issueCount > 0 ? `（${issueCount}）` : ''}
                    <ChevronDown
                      className={cn(
                        'transition-transform',
                        diagnosticsOpen && 'rotate-180'
                      )}
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <dl className='mt-2 grid gap-1.5 text-xs'>
                      <div className='flex justify-between gap-2'>
                        <dt className='text-muted-foreground'>识别模型</dt>
                        <dd className='truncate text-end'>
                          {current?.recognitionModel || '—'}
                        </dd>
                      </div>
                      <div className='flex justify-between gap-2'>
                        <dt className='text-muted-foreground'>置信度</dt>
                        <dd className='text-end tabular-nums'>
                          {current?.recognitionConfidence != null
                            ? current.recognitionConfidence.toFixed(2)
                            : '—'}
                        </dd>
                      </div>
                      <div className='flex justify-between gap-2'>
                        <dt className='text-muted-foreground'>最近识别</dt>
                        <dd className='truncate text-end'>
                          {formatKnowledgeDateTime(current?.lastRecognitionAt)}
                        </dd>
                      </div>
                    </dl>
                    {current?.recognitionWarnings?.length ? (
                      <ul className='mt-2 grid gap-1 text-xs leading-5 text-muted-foreground'>
                        {current.recognitionWarnings.map((item) => (
                          <li key={item}>· {item}</li>
                        ))}
                      </ul>
                    ) : null}
                    {current?.imageWarnings?.length ? (
                      <ul className='mt-2 grid gap-1 text-xs leading-5 text-amber-600'>
                        {current.imageWarnings.map((item) => (
                          <li key={item}>· {item}</li>
                        ))}
                      </ul>
                    ) : null}
                  </CollapsibleContent>
                </Collapsible>

                {!versionEditable && (
                  <p className='mt-3 text-xs leading-5 text-muted-foreground'>
                    当前版本不可编辑，修改需先「修改内容」派生新草稿。
                  </p>
                )}
              </div>

              <div className='shrink-0 border-t border-split px-4 py-2.5'>
                <div className='flex flex-wrap items-center gap-2'>
                  {canEditPage && (
                    <Button
                      disabled={!selectedPage || saveMutation.isPending || busy}
                      size='sm'
                      variant='ghost'
                      onClick={() => saveMutation.mutate({})}
                    >
                      保存草稿
                    </Button>
                  )}
                  {canRecognize && versionEditable && (
                    <Button
                      disabled={!selectedPage || recognizeMutation.isPending}
                      size='sm'
                      variant='ghost'
                      onClick={() => {
                        if (selectedPage) {
                          recognizeMutation.mutate(selectedPage.id)
                        }
                      }}
                    >
                      <RefreshCw />
                      重新识别
                    </Button>
                  )}
                </div>

                {canConfirm && canEditPage && (
                  <div className='mt-2 grid grid-cols-2 gap-2'>
                    <Button
                      disabled={!canConfirmCurrent || confirmMutation.isPending}
                      size='sm'
                      title={
                        current?.recognitionStatus !== 'REVIEW_REQUIRED'
                          ? '只有「待核对」的页面可以确认'
                          : undefined
                      }
                      onClick={() => {
                        if (selectedPage) {
                          confirmMutation.mutate({
                            advance: false,
                            pageId: selectedPage.id,
                          })
                        }
                      }}
                    >
                      <Check />
                      确认本页
                    </Button>
                    <Button
                      disabled={!canConfirmCurrent || confirmMutation.isPending}
                      size='sm'
                      variant='outline'
                      onClick={() => {
                        if (selectedPage) {
                          confirmMutation.mutate({
                            advance: true,
                            pageId: selectedPage.id,
                          })
                        }
                      }}
                    >
                      确认并下一页
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </PageCard>
      )}

      <Dialog open={viewerOpen} onOpenChange={setViewerOpen}>
        <DialogContent className='flex max-h-[calc(100svh-3rem)] flex-col gap-3 p-4 sm:max-w-5xl'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              第 {selectedPage?.pageLabel ?? selectedPage?.physicalPageNumber}{' '}
              页原图
            </DialogTitle>
          </DialogHeader>
          <KnowledgePageImage
            alt='页面原图'
            className='h-(--workbench-height)'
            emptyText='没有原图'
            src={current?.pageImageUrl ?? selectedPage?.pageImageUrl}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
