import { useMemo, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteAiContentFilter,
  fetchAiContentFilters,
  updateAiContentFilterStatus,
} from '@/api/modules/ai'
import type { AiContentFilter, AiContentFilterMatchType } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import {
  formatDateTime,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import {
  aiContentFilterMatchLabel,
  aiSceneLabel,
} from '@/features/ai-config/lib/labels'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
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
import { ContentFilterFormDialog } from './components/content-filter-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH = 'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type MatchTypeFilter = 'all' | AiContentFilterMatchType
type EnabledFilter = 'all' | 'enabled' | 'disabled'

interface SearchQuery {
  enabled: EnabledFilter
  keyword: string
  matchType: MatchTypeFilter
}

type PendingAction =
  | { kind: 'status', item: AiContentFilter }
  | { kind: 'delete', item: AiContentFilter }

function createSearchQuery(): SearchQuery {
  return { enabled: 'all', keyword: '', matchType: 'all' }
}

/**
 * 内容安全：敏感词围栏。命中后用户消息不发送给模型，并记录审计。
 * 规则只对管理员可见，C 端不会暴露词条内容。
 */
export function AiContentFiltersPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can(['system:ai:filter:add'])
  const canEdit = can(['system:ai:filter:edit'])
  const canRemove = can(['system:ai:filter:remove'])

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AiContentFilter | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const listQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchAiContentFilters(
        {
          enabled:
            applied.enabled === 'all' ? undefined : applied.enabled === 'enabled',
          keyword: applied.keyword.trim() || undefined,
          matchType: applied.matchType === 'all' ? undefined : applied.matchType,
          page,
          pageSize,
        },
        signal
      ),
    queryKey: ['ai-content-filters', applied, page, pageSize],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const total = listQuery.data?.total ?? 0

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['ai-content-filters'] })
  }

  const statusMutation = useMutation({
    mutationFn: (item: AiContentFilter) =>
      updateAiContentFilterStatus(item.id, !item.enabled),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (item: AiContentFilter) => deleteAiContentFilter(item.id),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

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

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (item: AiContentFilter) => {
    setEditing(item)
    setFormOpen(true)
  }

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除词条「${pending.item.keyword}」吗？删除后该敏感词不再拦截对话。`,
        destructive: true,
        title: '删除围栏词条',
      }
    }
    return pending.item.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用词条「${pending.item.keyword}」吗？停用后该词条不再拦截。`,
          destructive: true,
          title: '停用围栏词条',
        }
      : {
          confirmText: '启用',
          desc: `确认启用词条「${pending.item.keyword}」吗？`,
          destructive: false,
          title: '启用围栏词条',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='内容安全'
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
                新增词条
              </Button>
            ) : null}
          </>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-56'
            placeholder='输入关键词搜索'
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
            匹配方式
          </span>
          <Select
            items={[
              { label: '全部匹配方式', value: 'all' },
              { label: '包含匹配', value: 'CONTAINS' },
              { label: '正则匹配', value: 'REGEX' },
            ]}
            value={draft.matchType}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                matchType: (value ?? 'all') as MatchTypeFilter,
              }))
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部匹配方式</SelectItem>
              <SelectItem value='CONTAINS'>包含匹配</SelectItem>
              <SelectItem value='REGEX'>正则匹配</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>状态</span>
          <Select
            items={[
              { label: '全部状态', value: 'all' },
              { label: '启用', value: 'enabled' },
              { label: '停用', value: 'disabled' },
            ]}
            value={draft.enabled}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                enabled: (value ?? 'all') as EnabledFilter,
              }))
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              <SelectItem value='enabled'>启用</SelectItem>
              <SelectItem value='disabled'>停用</SelectItem>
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
              <TableHead className='w-64'>关键词</TableHead>
              <TableHead className='w-28'>匹配方式</TableHead>
              <TableHead className='w-72'>生效场景</TableHead>
              <TableHead className='w-64'>命中提示</TableHead>
              <TableHead className='w-20'>状态</TableHead>
              <TableHead className='w-40'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={resolveErrorMessage(listQuery.error)}
                variant='error'
                onRetry={() => void listQuery.refetch()}
              />
            ) : items.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='尚未配置围栏词条，可新增第一条敏感词规则。'
                title='暂无围栏词条'
                variant='empty'
              />
            ) : (
              items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <span className='block max-w-56 truncate font-mono text-xs text-foreground'>
                      {item.keyword}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={item.matchType === 'REGEX' ? 'warning' : 'secondary'}
                    >
                      {aiContentFilterMatchLabel(item.matchType)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {item.sceneCodes && item.sceneCodes.length > 0 ? (
                      <div className='flex flex-wrap gap-1'>
                        {item.sceneCodes.map((code) => (
                          <Badge key={code} variant='outline'>
                            {aiSceneLabel(code)}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className='text-sm text-muted-foreground'>所有场景</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className='block max-w-60 truncate text-sm text-muted-foreground'>
                      {item.hitMessage || '使用默认提示'}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={item.enabled ? 'success' : 'secondary'}>
                      {item.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(item.updatedAt)}
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canEdit ? (
                        <>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(item)}
                          >
                            编辑
                          </Button>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => setPending({ item, kind: 'status' })}
                          >
                            {item.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      ) : null}
                      {canRemove ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button size='inline' variant='link' />}
                          >
                            <MoreHorizontal />
                            <span className='sr-only'>更多操作</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-32'>
                            <DropdownMenuItem
                              variant='destructive'
                              onClick={() => setPending({ item, kind: 'delete' })}
                            >
                              删除
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))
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

      <ContentFilterFormDialog
        item={editing}
        open={formOpen}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmCopy.title}
        desc={confirmCopy.desc}
        confirmText={confirmCopy.confirmText}
        destructive={confirmCopy.destructive}
        isLoading={actionPending}
        onOpenChange={(open) => !open && !actionPending && setPending(null)}
        handleConfirm={() => {
          if (!pending) {
            return
          }
          if (pending.kind === 'delete') {
            deleteMutation.mutate(pending.item)
            return
          }
          statusMutation.mutate(pending.item)
        }}
      />
    </Page>
  )
}

export default AiContentFiltersPage
