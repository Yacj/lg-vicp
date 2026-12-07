import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { FileText, Plus, RotateCcw, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteKnowledgeDocument,
  fetchKnowledgeDocuments,
} from '@/api/modules/knowledge'
import { knowledgeDocTypes, knowledgeUserStatuses, type KnowledgeDocType, type KnowledgeDocument, type KnowledgeUserStatus } from '@/types/knowledge'
import {
  formatKnowledgeDate,
  formatKnowledgePageCount,
  knowledgeCoverKind,
  knowledgeDocTypeLabel,
  knowledgeUserStatusMeta,
} from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import { DataTableState } from '@/components/data-table/data-table-state'
import { Page, PageCard, PageToolbar } from '@/components/layout/page'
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
import { KnowledgeCreateDialog } from './components/knowledge-create-dialog'
import { KnowledgePageTitleFillDialog } from './components/knowledge-page-title-fill-dialog'

const PAGE_SIZE = 20

interface SearchQuery {
  keyword: string
  docType: KnowledgeDocType | 'all'
  userStatus: KnowledgeUserStatus | 'all'
}

function createSearchQuery(): SearchQuery {
  return { docType: 'all', keyword: '', userStatus: 'all' }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 知识库列表（卡片墙）。
 *
 * 知识库以图集、标准为主，封面和解析状态比列对齐更重要，
 * 因此不做「卡片 / 列表」切换，只保留卡片一种展示。
 */
export function KnowledgeDocumentsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [createOpen, setCreateOpen] = useState(false)
  const [titleFillOpen, setTitleFillOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeDocument | null>(
    null
  )
  /** 封面地址可能 404 / 过期，记录加载失败的地址，退回占位图而不是留破图 */
  const [failedCovers, setFailedCovers] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const markCoverFailed = useCallback((url: string) => {
    setFailedCovers((prev) => new Set(prev).add(url))
  }, [])

  const canAdd = can(['system:knowledge:doc:add'])
  const canRemove = can(['system:knowledge:doc:remove'])
  const canViewDetail = can(['system:knowledge:doc:list'])

  const params = useMemo(
    () => ({
      docType: applied.docType === 'all' ? undefined : applied.docType,
      keyword: applied.keyword.trim() || undefined,
      page,
      pageSize,
      userStatus: applied.userStatus === 'all' ? undefined : applied.userStatus,
    }),
    [applied, page, pageSize]
  )

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeDocuments(params, signal),
    queryKey: ['knowledge-documents', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] }),
    [queryClient]
  )

  const deleteMutation = useMutation({
    mutationFn: (document: KnowledgeDocument) =>
      deleteKnowledgeDocument(document.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      await refresh()
    },
  })

  const openDetail = (document: KnowledgeDocument) => {
    if (!canViewDetail) {
      return
    }
    void navigate({
      params: { id: document.id },
      to: '/knowledge/documents/$id',
    })
  }

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  const renderActions = (document: KnowledgeDocument) => (
    <div className='flex items-center gap-3'>
      {canViewDetail && (
        <Button size='inline' variant='link' onClick={() => openDetail(document)}>
          查看
        </Button>
      )}
      {canRemove && (
        <Button
          className='text-destructive'
          size='inline'
          variant='link'
          onClick={() => setDeleteTarget(document)}
        >
          删除
        </Button>
      )}
      {!canViewDetail && !canRemove && (
        <span className='text-sm text-muted-foreground'>—</span>
      )}
    </div>
  )

  return (
    <Page>
      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-60'
            placeholder='知识库名称 / 编号 / 来源机构'
            value={draft.keyword}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, keyword: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            类型
          </span>
          <Select
            items={[
              { label: '全部类型', value: 'all' },
              ...knowledgeDocTypes.map((value) => ({
                label: knowledgeDocTypeLabel(value),
                value,
              })),
            ]}
            value={draft.docType}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                docType: (value ?? 'all') as KnowledgeDocType | 'all',
              }))
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部类型</SelectItem>
              {knowledgeDocTypes.map((value) => (
                <SelectItem key={value} value={value}>
                  {knowledgeDocTypeLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            解析状态
          </span>
          <Select
            items={[
              { label: '全部状态', value: 'all' },
              ...knowledgeUserStatuses.map((value) => ({
                label: knowledgeUserStatusMeta(value).label,
                value,
              })),
            ]}
            value={draft.userStatus}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                userStatus: (value ?? 'all') as KnowledgeUserStatus | 'all',
              }))
            }
          >
            <SelectTrigger className='w-44'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              {knowledgeUserStatuses.map((value) => (
                <SelectItem key={value} value={value}>
                  {knowledgeUserStatusMeta(value).label}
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

      <PageCard className='flex flex-col gap-4 p-4'>
        {canAdd || canViewDetail ? (
          <PageToolbar>
            {canAdd ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus />
                新建知识库
              </Button>
            ) : null}
            {canViewDetail ? (
              <Button variant='outline' onClick={() => setTitleFillOpen(true)}>
                <Wand2 />
                补全页面标题
              </Button>
            ) : null}
          </PageToolbar>
        ) : null}
        <div>
        {listQuery.isPending ? (
          <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'>
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className='h-64 animate-pulse rounded-lg border bg-muted/40'
              />
            ))}
          </div>
        ) : listQuery.isError ? (
          <DataTableState
            colSpan={1}
            variant='error'
            onRetry={() => void listQuery.refetch()}
          />
        ) : rows.length === 0 ? (
          <DataTableState
            colSpan={1}
            description={
              canAdd
                ? '点击「新建知识库」添加图集、标准或产品资料'
                : '请联系有权限的管理员添加资料'
            }
            title='还没有知识库'
            variant='empty'
          />
        ) : (
          <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'>
            {rows.map((document) => {
              const status = knowledgeUserStatusMeta(document.userStatus)
              const coverUrl = document.coverImageUrl ?? ''
              const showCover = Boolean(coverUrl) && !failedCovers.has(coverUrl)
              return (
                <article
                  key={document.id}
                  className='group flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card transition-colors hover:border-primary/60'
                >
                  <button
                    className='flex min-w-0 flex-1 flex-col text-left'
                    type='button'
                    onClick={() => openDetail(document)}
                  >
                    <span className='relative grid h-28 place-items-center overflow-hidden bg-muted/50'>
                      {showCover ? (
                        <img
                          alt={`${document.title} 封面`}
                          className='h-full w-full object-cover'
                          loading='lazy'
                          src={coverUrl}
                          onError={() => markCoverFailed(coverUrl)}
                        />
                      ) : (
                        <span className='flex flex-col items-center gap-1.5 text-muted-foreground'>
                          <FileText className='size-6' strokeWidth={1.5} />
                          <span className='text-xs font-medium'>
                            {knowledgeCoverKind(document)}
                          </span>
                        </span>
                      )}
                      <span className='absolute top-2 left-2'>
                        <Badge dot variant={status.tone}>
                          {status.label}
                        </Badge>
                      </span>
                    </span>
                    <span className='flex flex-1 flex-col gap-2 p-4'>
                      <span className='line-clamp-2 font-medium break-words text-foreground'>
                        {document.title}
                      </span>
                      <span className='flex items-center justify-between gap-2 text-xs text-muted-foreground'>
                        <span>{knowledgeDocTypeLabel(document.docType)}</span>
                        <span>
                          {formatKnowledgePageCount(
                            document.currentVersion?.pageCount
                          )}
                        </span>
                      </span>
                      <span className='mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground'>
                        <span className='truncate'>
                          {document.docNumber || document.sourceOrg || '—'}
                        </span>
                        <span className='shrink-0'>
                          {formatKnowledgeDate(document.updatedAt)}
                        </span>
                      </span>
                    </span>
                  </button>
                  <div className='border-t px-4 py-2'>
                    {renderActions(document)}
                  </div>
                </article>
              )
            })}
          </div>
        )}
        {total > 0 && (
          <div className='mt-4 border-t border-split pt-3'>
            <DataTablePagination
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
          </div>
        )}
        </div>
      </PageCard>

      <KnowledgeCreateDialog
        open={createOpen}
        onCreated={(documentId) => {
          setCreateOpen(false)
          void navigate({
            params: { id: documentId },
            to: '/knowledge/documents/$id',
          })
        }}
        onOpenChange={setCreateOpen}
      />

      <KnowledgePageTitleFillDialog
        open={titleFillOpen}
        onOpenChange={setTitleFillOpen}
        onApplied={() => void refresh()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除知识库'
        desc={
          deleteTarget
            ? `确认删除「${deleteTarget.title}」？解析内容和历史版本将一并清理。`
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
    </Page>
  )
}

export default KnowledgeDocumentsPage
