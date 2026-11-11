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
  deleteAiQuickPrompt,
  disableAiQuickPrompt,
  enableAiQuickPrompt,
  fetchAiQuickPrompts,
} from '@/api/modules/ai'
import type { AiQuickPrompt, AiQuickPromptPosition } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  aiQuickPromptActionLabel,
  aiQuickPromptIconLabel,
  aiQuickPromptIconMark,
  aiQuickPromptPositionLabel,
  AI_QUICK_PROMPT_POSITION_OPTIONS,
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
import { QuickPromptFormDialog } from './components/quick-prompt-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH = 'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type PositionFilter = 'all' | AiQuickPromptPosition
type EnabledFilter = 'all' | 'enabled' | 'disabled'

interface SearchQuery {
  enabled: EnabledFilter
  keyword: string
  position: PositionFilter
}

type PendingAction =
  | { kind: 'toggle', item: AiQuickPrompt }
  | { kind: 'delete', item: AiQuickPrompt }

function createSearchQuery(): SearchQuery {
  return { enabled: 'all', keyword: '', position: 'all' }
}

/**
 * 快捷提问：用户可在 C 端一键发起常用问题，仍可自由输入。
 * 列表为服务端分页，筛选条件变更后回到第一页。
 */
export function AiQuickPromptsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canCreate = can(['system:ai:quick-prompt:create'])
  const canUpdate = can(['system:ai:quick-prompt:update'])
  const canDelete = can(['system:ai:quick-prompt:delete'])

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AiQuickPrompt | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const listQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchAiQuickPrompts(
        {
          enabled:
            applied.enabled === 'all' ? undefined : applied.enabled === 'enabled',
          keyword: applied.keyword.trim() || undefined,
          page,
          pageSize,
          position: applied.position === 'all' ? undefined : applied.position,
        },
        signal
      ),
    queryKey: ['ai-quick-prompts', applied, page, pageSize],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const total = listQuery.data?.total ?? 0

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['ai-quick-prompts'] })
  }

  const toggleMutation = useMutation({
    mutationFn: (item: AiQuickPrompt) =>
      item.enabled ? disableAiQuickPrompt(item.id) : enableAiQuickPrompt(item.id),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (item: AiQuickPrompt) => deleteAiQuickPrompt(item.id),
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

  const openEdit = (item: AiQuickPrompt) => {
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
        desc: `确认删除快捷提问「${pending.item.title}」吗？删除后 C 端不再展示。`,
        destructive: true,
        title: '删除快捷提问',
      }
    }
    return pending.item.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用快捷提问「${pending.item.title}」吗？停用后 C 端不再展示。`,
          destructive: true,
          title: '停用快捷提问',
        }
      : {
          confirmText: '启用',
          desc: `确认启用快捷提问「${pending.item.title}」吗？启用后 C 端将展示。`,
          destructive: false,
          title: '启用快捷提问',
        }
  })()

  const actionPending = toggleMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='快捷提问'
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
            {canCreate ? (
              <Button onClick={openCreate}>
                <Plus />
                新增快捷提问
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
            placeholder='标题'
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
          <span className='text-sm leading-5 font-medium text-foreground'>位置</span>
          <Select
            items={[
              { label: '全部位置', value: 'all' },
              ...AI_QUICK_PROMPT_POSITION_OPTIONS,
            ]}
            value={draft.position}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                position: (value ?? 'all') as PositionFilter,
              }))
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部位置</SelectItem>
              {AI_QUICK_PROMPT_POSITION_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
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
              <TableHead className='w-80'>标题</TableHead>
              <TableHead className='w-32'>位置</TableHead>
              <TableHead className='w-24'>图标</TableHead>
              <TableHead className='w-28'>动作类型</TableHead>
              <TableHead className='w-16'>排序</TableHead>
              <TableHead className='w-20'>状态</TableHead>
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
                description='添加快捷提问后，用户可以在 C 端一键发起常用问题。'
                title='暂无快捷提问'
                variant='empty'
              />
            ) : (
              items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className='min-w-0'>
                      <p className='truncate text-sm text-foreground'>{item.title}</p>
                      <p className='line-clamp-1 text-xs text-muted-foreground'>
                        {item.content}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {aiQuickPromptPositionLabel(item.position)}
                  </TableCell>
                  <TableCell>
                    <div className='flex items-center gap-2'>
                      <span className='flex size-6 items-center justify-center rounded-sm bg-fill text-xs font-medium text-muted-foreground'>
                        {aiQuickPromptIconMark(item.icon)}
                      </span>
                      <span className='text-sm text-muted-foreground'>
                        {aiQuickPromptIconLabel(item.icon)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {aiQuickPromptActionLabel(item.actionType)}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground tabular-nums'>
                    {item.sortOrder}
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={item.enabled ? 'success' : 'secondary'}>
                      {item.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canUpdate ? (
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
                            onClick={() => setPending({ item, kind: 'toggle' })}
                          >
                            {item.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      ) : null}
                      {canDelete ? (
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

      <QuickPromptFormDialog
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
          toggleMutation.mutate(pending.item)
        }}
      />
    </Page>
  )
}

export default AiQuickPromptsPage
