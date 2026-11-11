import { useMemo, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { KnowledgePageListItem } from '@/types/knowledge'
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  ScanText,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteVersionPage,
  fetchVersionPages,
  recognizeKnowledgePage,
  updateVersionPage,
} from '@/api/modules/knowledge'
import { pageRecognitionMeta, recognitionResolvedCount } from '@/lib/knowledge'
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
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTableState } from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { PageCard } from '@/components/layout/page'
import { KnowledgePageImage } from './knowledge-page-image'

const PAGE_SIZE = 24

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface KnowledgePageGalleryProps {
  versionId: string | null
  enabled: boolean
  versionEditable: boolean
  canRecognize?: boolean
  onReviewPage: (physicalPageNumber: number) => void
}

/**
 * 原文页面：页图墙 + 页面详情工作台。
 *
 * 详情弹窗负责「对照原图确认这一页是什么」，因此同时给到页图、页码/标题、识别文本与上下页；
 * 页码与标题的写入和删除仍受版本可编辑约束，已发布版本只能查看。
 */
export function KnowledgePageGallery({
  versionId,
  enabled,
  versionEditable,
  canRecognize = false,
  onReviewPage,
}: KnowledgePageGalleryProps) {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [label, setLabel] = useState('')
  const [title, setTitle] = useState('')
  const [deleteTarget, setDeleteTarget] =
    useState<KnowledgePageListItem | null>(null)

  const query = useQuery({
    enabled: enabled && Boolean(versionId),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchVersionPages(versionId as string, page, pageSize, signal),
    queryKey: ['knowledge-pages', versionId, page, pageSize],
  })

  const items = useMemo(() => query.data?.items ?? [], [query.data])
  const total = query.data?.total ?? 0
  const summary = query.data?.pageRecognitionSummary ?? null

  const activeIndex = items.findIndex((item) => item.id === activeId)
  const active = activeIndex >= 0 ? items[activeIndex] : null
  const activeStatus = pageRecognitionMeta(active?.recognitionStatus)

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['knowledge-pages'] })
    await queryClient.invalidateQueries({ queryKey: ['knowledge-workspace'] })
    await queryClient.invalidateQueries({
      queryKey: ['knowledge-pages-summary'],
    })
  }

  const openPage = (item: KnowledgePageListItem) => {
    setActiveId(item.id)
    setEditing(false)
    setLabel(item.pageLabel ?? '')
    setTitle(item.pageTitle ?? '')
  }

  const goTo = (offset: number) => {
    const next = items[activeIndex + offset]
    if (!next) {
      return
    }
    setActiveId(next.id)
    setEditing(false)
    setLabel(next.pageLabel ?? '')
    setTitle(next.pageTitle ?? '')
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!active || !versionId) {
        throw new Error('缺少页面信息')
      }
      return updateVersionPage(versionId, active.physicalPageNumber, {
        pageLabel: label.trim() || null,
        pageTitle: title.trim() || null,
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success('页面信息已保存')
      setEditing(false)
      setActiveId(result.page.id)
      await refresh()
    },
  })

  const recognizeMutation = useMutation({
    mutationFn: (pageId: string) => recognizeKnowledgePage(pageId, true),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message || '已提交重新识别')
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (item: KnowledgePageListItem) => {
      if (!versionId) {
        throw new Error('缺少版本信息')
      }
      return deleteVersionPage(versionId, item.physicalPageNumber)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      setActiveId(null)
      await refresh()
    },
  })

  if (!versionId) {
    return (
      <PageCard className='p-6 text-sm text-muted-foreground'>
        当前还没有版本，无法查看页面。
      </PageCard>
    )
  }

  return (
    <div className='grid gap-4'>
      <PageCard className='flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-sm'>
        <span className='font-medium'>共 {total} 页</span>
        {summary && (
          <>
            <span className='flex items-center gap-1.5'>
              <span className='size-1.5 rounded-full bg-emerald-500' />
              已确认
              <span className='font-medium tabular-nums'>
                {summary.confirmed}
              </span>
            </span>
            <span className='flex items-center gap-1.5'>
              <span className='size-1.5 rounded-full bg-amber-500' />
              待核对
              <span className='font-medium tabular-nums'>
                {summary.reviewRequired}
              </span>
            </span>
            {summary.pending + summary.processing > 0 && (
              <span className='flex items-center gap-1.5'>
                <span className='size-1.5 rounded-full bg-primary' />
                识别中
                <span className='font-medium tabular-nums'>
                  {summary.pending + summary.processing}
                </span>
              </span>
            )}
            {summary.failed > 0 && (
              <span className='flex items-center gap-1.5 text-destructive'>
                <span className='size-1.5 rounded-full bg-destructive' />
                识别失败
                <span className='font-medium tabular-nums'>
                  {summary.failed}
                </span>
              </span>
            )}
            {summary.missingImage > 0 && (
              <span className='flex items-center gap-1.5 text-amber-600'>
                <span className='size-1.5 rounded-full bg-amber-500' />
                缺页面图
                <span className='font-medium tabular-nums'>
                  {summary.missingImage}
                </span>
              </span>
            )}
            <span className='text-muted-foreground'>
              已出结果 {recognitionResolvedCount(summary)} / {summary.total}
            </span>
          </>
        )}
        {!versionEditable && (
          <Badge className='ms-auto' variant='secondary'>
            当前版本只读
          </Badge>
        )}
      </PageCard>

      <PageCard className='p-4'>
        {query.isPending ? (
          <div className='grid gap-3 sm:grid-cols-3 xl:grid-cols-6'>
            {Array.from({ length: 12 }).map((_, index) => (
              <div
                key={index}
                className='aspect-3/4 animate-pulse rounded-md border border-split bg-muted/40'
              />
            ))}
          </div>
        ) : query.isError ? (
          <DataTableState
            variant='error'
            colSpan={1}
            onRetry={() => void query.refetch()}
          />
        ) : items.length === 0 ? (
          <DataTableState
            colSpan={1}
            variant='empty'
            title='还没有资料页面'
            description='该版本尚未生成页图，或内容按纯文本方式解析'
          />
        ) : (
          <div className='grid gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6'>
            {items.map((item) => {
              const status = pageRecognitionMeta(item.recognitionStatus)
              return (
                <button
                  key={item.id}
                  className='group relative flex flex-col overflow-hidden rounded-md border border-split bg-card text-left transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-hidden'
                  type='button'
                  onClick={() => openPage(item)}
                >
                  <span className='relative grid aspect-3/4 place-items-center overflow-hidden bg-muted/30'>
                    {item.pageImageUrl ? (
                      <img
                        alt={`第 ${item.pageLabel ?? item.physicalPageNumber} 页`}
                        className='h-full w-full object-contain transition-transform duration-200 group-hover:scale-105'
                        loading='lazy'
                        src={item.pageImageUrl}
                      />
                    ) : (
                      <span className='px-2 text-center text-xs text-muted-foreground'>
                        页图未生成
                      </span>
                    )}
                    <span className='absolute start-1.5 top-1.5'>
                      <Badge dot variant={status.tone}>
                        {status.label}
                      </Badge>
                    </span>
                  </span>
                  <span className='flex flex-col gap-0.5 border-t border-split px-2 py-2'>
                    <span className='truncate text-xs font-medium'>
                      第 {item.pageLabel ?? item.physicalPageNumber} 页
                    </span>
                    <span className='line-clamp-1 text-xs text-muted-foreground'>
                      {item.pageTitle || item.sectionPath || '未标注标题'}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <DataTablePagination
          className='mt-4 border-t border-split pt-3'
          isFetching={query.isFetching}
          page={page}
          pageSize={pageSize}
          pageSizeOptions={[12, 24, 48]}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <Dialog
        open={Boolean(active)}
        onOpenChange={(open) => {
          if (!open) {
            setActiveId(null)
            setEditing(false)
          }
        }}
      >
        <DialogContent className='flex max-h-[calc(100svh-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl'>
          <DialogHeader className='shrink-0 border-b border-split px-5 py-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <DialogTitle className='text-base'>
                第 {active?.pageLabel ?? active?.physicalPageNumber} 页
              </DialogTitle>
              <Badge dot variant={activeStatus.tone}>
                {activeStatus.label}
              </Badge>
            </div>
            <DialogDescription className='truncate'>
              文件页序 {active?.physicalPageNumber}
              {active?.sectionPath ? ` · ${active.sectionPath}` : ''}
            </DialogDescription>
          </DialogHeader>

          <div className='flex shrink-0 items-center justify-between gap-2 border-b border-split bg-muted/30 px-5 py-2'>
            <span className='text-xs text-muted-foreground'>
              第 {activeIndex + 1} / {items.length} 页
            </span>
            <div className='flex items-center gap-1'>
              <Button
                disabled={activeIndex <= 0}
                size='sm'
                variant='outline'
                onClick={() => goTo(-1)}
              >
                <ChevronLeft />
                上一页
              </Button>
              <Button
                disabled={activeIndex < 0 || activeIndex >= items.length - 1}
                size='sm'
                variant='outline'
                onClick={() => goTo(1)}
              >
                下一页
                <ChevronRight />
              </Button>
            </div>
          </div>

          <div className='grid min-h-0 flex-1 gap-0 lg:grid-cols-[minmax(0,1fr)_21rem]'>
            <div className='flex min-h-0 flex-col p-4'>
              <KnowledgePageImage
                alt={`第 ${active?.pageLabel ?? active?.physicalPageNumber} 页原图`}
                className='h-full min-h-56'
                src={active?.pageImageUrl}
              />
            </div>

            <div className='min-h-0 overflow-y-auto border-t border-split p-4 lg:border-s lg:border-t-0'>
              <h3 className='text-sm font-semibold'>页面信息</h3>

              <dl className='mt-3 grid gap-2.5 text-sm'>
                <div className='flex items-baseline justify-between gap-3'>
                  <dt className='shrink-0 text-muted-foreground'>文件页序</dt>
                  <dd className='truncate text-end tabular-nums'>
                    {active?.physicalPageNumber ?? '—'}
                  </dd>
                </div>
                <div className='flex items-baseline justify-between gap-3'>
                  <dt className='shrink-0 text-muted-foreground'>所属章节</dt>
                  <dd
                    className='truncate text-end'
                    title={active?.sectionPath ?? ''}
                  >
                    {active?.sectionPath || '—'}
                  </dd>
                </div>
                <div className='flex items-baseline justify-between gap-3'>
                  <dt className='shrink-0 text-muted-foreground'>识别状态</dt>
                  <dd className='truncate text-end'>{activeStatus.label}</dd>
                </div>
              </dl>

              <div className='mt-4 grid gap-3 border-t border-split pt-4'>
                <div className='grid gap-1.5'>
                  <Label htmlFor='page-label'>资料页码</Label>
                  {editing ? (
                    <Input
                      id='page-label'
                      placeholder='例如：12'
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  ) : (
                    <p className='text-sm'>{active?.pageLabel || '未标注'}</p>
                  )}
                </div>
                <div className='grid gap-1.5'>
                  <Label htmlFor='page-title'>页面标题</Label>
                  {editing ? (
                    <Input
                      id='page-title'
                      placeholder='例如：4.2 抗压强度'
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                    />
                  ) : (
                    <p className='text-sm break-words'>
                      {active?.pageTitle || '未标注标题'}
                    </p>
                  )}
                </div>
              </div>

              {active?.lastRecognitionError ? (
                <p className='mt-3 rounded-md border border-destructive-border bg-destructive-bg px-2 py-1.5 text-xs break-words text-destructive'>
                  {active.lastRecognitionError}
                </p>
              ) : null}

              <div className='mt-4 border-t border-split pt-4'>
                <h3 className='text-sm font-semibold'>识别文本</h3>
                <p className='mt-1 text-xs text-muted-foreground'>
                  逐页文本用于问答检索，修正请到「核对识别结果」。
                </p>
                {active?.parsedText?.trim() || active?.extractedText?.trim() ? (
                  <div className='mt-2 max-h-56 overflow-y-auto rounded-md border border-split bg-muted/30 p-2 text-xs leading-5 break-words whitespace-pre-wrap'>
                    {active.parsedText?.trim() || active.extractedText}
                  </div>
                ) : (
                  <p className='mt-2 text-xs text-muted-foreground'>
                    该页还没有识别文本。
                  </p>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className='shrink-0 flex-wrap items-center gap-2 border-t border-split px-5 py-3 sm:justify-between'>
            <div className='flex flex-wrap items-center gap-2'>
              {versionEditable ? (
                <>
                  <Button
                    className='text-destructive'
                    size='sm'
                    variant='ghost'
                    onClick={() => active && setDeleteTarget(active)}
                  >
                    <Trash2 />
                    删除此页
                  </Button>
                  {canRecognize ? (
                    <Button
                      disabled={recognizeMutation.isPending}
                      size='sm'
                      variant='ghost'
                      onClick={() =>
                        active && recognizeMutation.mutate(active.id)
                      }
                    >
                      <ScanText />
                      重新识别
                    </Button>
                  ) : null}
                </>
              ) : (
                <span className='text-xs text-muted-foreground'>
                  当前版本不可编辑，修改需先「修改内容」派生草稿。
                </span>
              )}
            </div>

            <div className='flex flex-wrap items-center gap-2'>
              {active?.recognitionStatus === 'REVIEW_REQUIRED' ||
              active?.recognitionStatus === 'FAILED' ? (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    if (active) {
                      onReviewPage(active.physicalPageNumber)
                      setActiveId(null)
                    }
                  }}
                >
                  去核对
                </Button>
              ) : null}

              {editing ? (
                <>
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => {
                      setEditing(false)
                      setLabel(active?.pageLabel ?? '')
                      setTitle(active?.pageTitle ?? '')
                    }}
                  >
                    <X />
                    取消
                  </Button>
                  <Button
                    disabled={saveMutation.isPending}
                    size='sm'
                    onClick={() => saveMutation.mutate()}
                  >
                    保存
                  </Button>
                </>
              ) : (
                <>
                  {versionEditable ? (
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => setEditing(true)}
                    >
                      <Pencil />
                      编辑页码与标题
                    </Button>
                  ) : null}
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => setActiveId(null)}
                  >
                    关闭
                  </Button>
                </>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除页面'
        desc={
          deleteTarget
            ? `确认删除第 ${deleteTarget.pageLabel ?? deleteTarget.physicalPageNumber} 页？删除后页码需要重新整理。`
            : ''
        }
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) =>
          !open && !deleteMutation.isPending && setDeleteTarget(null)
        }
        handleConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget)
          }
        }}
      />
    </div>
  )
}
