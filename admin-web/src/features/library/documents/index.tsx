import { useMemo, useState } from 'react'
import { format } from 'date-fns'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  PUBLIC_LIBRARY_PERMISSIONS,
  isPublicLibraryInlineMime,
  publicLibraryStatuses,
  publicLibraryStatusLabel,
  type PublicLibraryDocument,
  type PublicLibraryStatus,
} from '@/types/public-library'
import {
  FileText,
  Loader2,
  MoreHorizontal,
  Plus,
  RotateCcw,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteLibraryDocument,
  fetchLibraryCategories,
  fetchLibraryDocuments,
  fetchLibraryPreviewUrl,
  publishLibraryDocument,
  unpublishLibraryDocument,
} from '@/api/modules/public-library'
import {
  publicLibraryDocumentMeta,
  publicLibraryStatusMeta,
} from '@/lib/public-library'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { LibraryDocumentDialog } from './components/library-document-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7
const ALL_CATEGORIES = 'all'
const ALL_STATUSES = 'all'

interface Filters {
  keyword: string
  categoryId: string
  status: PublicLibraryStatus | typeof ALL_STATUSES
}

const EMPTY_FILTERS: Filters = {
  categoryId: ALL_CATEGORIES,
  keyword: '',
  status: ALL_STATUSES,
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

/**
 * 公开文库资料管理。
 *
 * 独立实体 `public_library_documents`：上架只改 C 端可读性，
 * 不生成知识库文档/分块/向量，也不进入 AI 检索。
 */
export function LibraryDocumentsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can([PUBLIC_LIBRARY_PERMISSIONS.create])
  const canEdit = can([PUBLIC_LIBRARY_PERMISSIONS.update])
  const canPublish = can([PUBLIC_LIBRARY_PERMISSIONS.publish])
  const canRemove = can([PUBLIC_LIBRARY_PERMISSIONS.delete])

  const [draftKeyword, setDraftKeyword] = useState('')
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<PublicLibraryDocument | null>(null)
  const [pendingPublish, setPendingPublish] =
    useState<PublicLibraryDocument | null>(null)
  const [pendingDelete, setPendingDelete] =
    useState<PublicLibraryDocument | null>(null)

  const categoriesQuery = useQuery({
    queryFn: ({ signal }) => fetchLibraryCategories(signal),
    queryKey: ['library-categories'],
  })

  const query = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchLibraryDocuments(
        {
          categoryId:
            filters.categoryId === ALL_CATEGORIES
              ? undefined
              : filters.categoryId,
          keyword: filters.keyword || undefined,
          page,
          pageSize,
          sort: 'latest',
          status: filters.status === ALL_STATUSES ? undefined : filters.status,
        },
        signal
      ),
    queryKey: ['library-documents', filters, page, pageSize],
  })

  const documents = query.data?.items ?? []
  const total = query.data?.total ?? 0

  const categories = useMemo(
    () => (categoriesQuery.data?.items ?? []).filter((item) => item.enabled),
    [categoriesQuery.data]
  )

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['library-documents'] })
    await queryClient.invalidateQueries({ queryKey: ['library-categories'] })
  }

  const publishMutation = useMutation({
    mutationFn: (document: PublicLibraryDocument) =>
      document.status === 'PUBLISHED'
        ? unpublishLibraryDocument(document.id)
        : publishLibraryDocument(document.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (_result, document) => {
      toast.success(
        document.status === 'PUBLISHED' ? '资料已下架' : '资料已上架'
      )
      setPendingPublish(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (document: PublicLibraryDocument) =>
      deleteLibraryDocument(document.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPendingDelete(null)
      await refresh()
    },
  })

  const previewMutation = useMutation({
    mutationFn: (document: PublicLibraryDocument) =>
      fetchLibraryPreviewUrl(document.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: (result) => {
      if (!result.url) {
        toast.error('未取得预览地址')
        return
      }
      if (!isPublicLibraryInlineMime(result.mimeType)) {
        toast.info('Word 资料不支持浏览器内联预览，已开始下载')
      }
      window.open(result.url, '_blank', 'noopener,noreferrer')
    },
  })

  const applyFilters = (next: Partial<Filters>) => {
    setFilters((prev) => ({ ...prev, ...next }))
    setPage(1)
  }

  const resetFilters = () => {
    setDraftKeyword('')
    setFilters(EMPTY_FILTERS)
    setPage(1)
  }

  const actionPending = publishMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='公开文库'
        actions={
          <>
            <Button
              disabled={query.isFetching}
              variant='outline'
              onClick={() => void query.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd && (
              <Button
                onClick={() => {
                  setEditing(null)
                  setDialogOpen(true)
                }}
              >
                <Plus />
                新增资料
              </Button>
            )}
          </>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-64'
            maxLength={120}
            placeholder='按标题或简介搜索'
            value={draftKeyword}
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applyFilters({ keyword: draftKeyword.trim() })
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            分类
          </span>
          <Select
            items={[
              { label: '全部分类', value: ALL_CATEGORIES },
              ...categories.map((category) => ({
                label: category.name,
                value: category.id,
              })),
            ]}
            value={filters.categoryId}
            onValueChange={(value) =>
              applyFilters({ categoryId: value ?? ALL_CATEGORIES })
            }
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_CATEGORIES}>全部分类</SelectItem>
              {categories.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            状态
          </span>
          <Select
            items={[
              { label: '全部状态', value: ALL_STATUSES },
              ...publicLibraryStatuses.map((status) => ({
                label: publicLibraryStatusLabel(status),
                value: status,
              })),
            ]}
            value={filters.status}
            onValueChange={(value) =>
              applyFilters({
                status: value as PublicLibraryStatus | typeof ALL_STATUSES,
              })
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_STATUSES}>全部状态</SelectItem>
              {publicLibraryStatuses.map((status) => (
                <SelectItem key={status} value={status}>
                  {publicLibraryStatusLabel(status)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant='outline'
          onClick={() => applyFilters({ keyword: draftKeyword.trim() })}
        >
          查询
        </Button>
        <Button variant='outline' onClick={resetFilters}>
          <RotateCcw />
          重置
        </Button>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          fixed
        >
          <TableHeader>
            <TableRow>
              <TableHead className='min-w-72'>资料</TableHead>
              <TableHead className='w-32'>分类</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-16'>排序</TableHead>
              <TableHead className='w-28'>上传人</TableHead>
              <TableHead className='w-40'>更新时间</TableHead>
              <TableHead className='w-40'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={8} />
            ) : query.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={errorMessage(query.error)}
                variant='error'
                onRetry={() => void query.refetch()}
              />
            ) : documents.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='上传第一份 PDF 或 DOCX 资料后即可上架到 C 端公开文库。'
                title='还没有公开文库资料'
                variant='empty'
              />
            ) : (
              documents.map((document) => {
                const status = publicLibraryStatusMeta(document.status)
                return (
                  <TableRow key={document.id}>
                    <TableCell>
                      <div className='flex min-w-0 items-start gap-2'>
                        <span className='mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm border border-input bg-fill'>
                          <FileText className='size-4 text-muted-foreground' />
                        </span>
                        <div className='min-w-0'>
                          <p className='truncate text-sm text-foreground'>
                            {document.title}
                          </p>
                          <p className='truncate text-xs text-muted-foreground'>
                            {publicLibraryDocumentMeta(document)}
                          </p>
                          {document.summary ? (
                            <p className='mt-0.5 line-clamp-1 text-xs text-fg-tertiary'>
                              {document.summary}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {document.categoryName || '未分类'}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={status.tone}>
                        {status.label}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-muted-foreground tabular-nums'>
                      {document.sortOrder}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {document.uploaderName || '—'}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground tabular-nums'>
                      {formatDateTime(
                        document.publishedAt ?? document.updatedAt
                      )}
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-3'>
                        <Button
                          disabled={previewMutation.isPending}
                          size='inline'
                          variant='link'
                          onClick={() => previewMutation.mutate(document)}
                        >
                          {previewMutation.isPending &&
                          previewMutation.variables?.id === document.id ? (
                            <Loader2 className='animate-spin' />
                          ) : null}
                          预览
                        </Button>
                        {canEdit && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => {
                              setEditing(document)
                              setDialogOpen(true)
                            }}
                          >
                            编辑
                          </Button>
                        )}
                        {(canPublish || canRemove) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={<Button size='inline' variant='link' />}
                            >
                              <MoreHorizontal />
                              <span className='sr-only'>更多操作</span>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align='end' className='w-32'>
                              {canPublish && (
                                <DropdownMenuItem
                                  onClick={() => setPendingPublish(document)}
                                >
                                  {document.status === 'PUBLISHED'
                                    ? '下架'
                                    : '上架'}
                                </DropdownMenuItem>
                              )}
                              {canRemove && (
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => setPendingDelete(document)}
                                >
                                  删除
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
        <div className='border-t border-split px-4 py-2'>
          <DataTablePagination
            isFetching={query.isFetching}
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
      </PageCard>

      <LibraryDocumentDialog
        categories={categoriesQuery.data?.items ?? []}
        document={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refresh}
      />

      <ConfirmDialog
        open={Boolean(pendingPublish)}
        title={pendingPublish?.status === 'PUBLISHED' ? '下架资料' : '上架资料'}
        desc={
          pendingPublish?.status === 'PUBLISHED'
            ? `确认将「${pendingPublish?.title ?? ''}」下架？下架后 C 端列表、详情与下载立即不可用。`
            : `确认将「${pendingPublish?.title ?? ''}」上架到 C 端公开文库？上架后所有登录用户可浏览与下载，但不会被 AI 检索。`
        }
        confirmText={pendingPublish?.status === 'PUBLISHED' ? '下架' : '上架'}
        destructive={pendingPublish?.status === 'PUBLISHED'}
        isLoading={actionPending}
        onOpenChange={(open) =>
          !open && !actionPending && setPendingPublish(null)
        }
        handleConfirm={() => {
          if (pendingPublish) {
            publishMutation.mutate(pendingPublish)
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title='删除资料'
        desc={`确认删除「${pendingDelete?.title ?? ''}」？删除后 C 端立即不可读，文件资产保留以便追溯。`}
        confirmText='删除'
        destructive
        isLoading={actionPending}
        onOpenChange={(open) =>
          !open && !actionPending && setPendingDelete(null)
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

export default LibraryDocumentsPage
