import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteDictionaryItem,
  fetchDictionaryItems,
  updateDictionaryItem,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDictionaryItem } from '@/types/system-org'
import { usePermissions } from '@/hooks/use-permissions'
import { useGoBack } from '@/hooks/use-go-back'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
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
import { DictItemFormDialog } from './components/dict-item-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH =
  'sticky right-0 z-30 w-40 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-40 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type EnabledFilter = 'all' | 'enabled' | 'disabled'

interface ItemSearchQuery {
  keyword: string
  enabled: EnabledFilter
}

type PendingAction =
  | { kind: 'status'; item: SystemDictionaryItem }
  | { kind: 'delete'; item: SystemDictionaryItem }

function createSearchQuery(): ItemSearchQuery {
  return { enabled: 'all', keyword: '' }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export interface SystemDictItemsPageProps {
  dictionaryId: string
  dictionaryName?: string
}

export function SystemDictItemsPage({
  dictionaryId,
  dictionaryName,
}: SystemDictItemsPageProps) {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [draft, setDraft] = useState<ItemSearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<ItemSearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SystemDictionaryItem | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const canAdd = can(['system:dict:item:add'])
  const canEdit = can(['system:dict:edit'])
  const canRemove = can(['system:dict:remove'])

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchDictionaryItems(dictionaryId, signal),
    queryKey: ['system-dictionary-items', dictionaryId],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])

  const filtered = useMemo(() => {
    const target = applied.keyword.trim().toLocaleLowerCase()
    return items.filter((item) => {
      if (applied.enabled !== 'all') {
        const wanted = applied.enabled === 'enabled'
        if (item.enabled !== wanted) {
          return false
        }
      }
      if (!target) {
        return true
      }
      return [item.label, item.value].some((value) =>
        value.toLocaleLowerCase().includes(target)
      )
    })
  }, [applied, items])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const refresh = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ['system-dictionary-items', dictionaryId],
      }),
    [dictionaryId, queryClient]
  )

  const statusMutation = useMutation({
    mutationFn: (item: SystemDictionaryItem) =>
      updateDictionaryItem(dictionaryId, item.id, { enabled: !item.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (item: SystemDictionaryItem) =>
      deleteDictionaryItem(dictionaryId, item.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (item: SystemDictionaryItem) => {
    setEditing(item)
    setFormOpen(true)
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

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除字典项「${pending.item.label}」吗？删除后无法恢复。`,
        destructive: true,
        title: '删除字典项',
      }
    }
    return pending.item.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用字典项「${pending.item.label}」吗？`,
          destructive: true,
          title: '停用字典项',
        }
      : {
          confirmText: '启用',
          desc: `确认启用字典项「${pending.item.label}」吗？`,
          destructive: false,
          title: '启用字典项',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  const goBack = useGoBack(() => {
    void navigate({ params: { _splat: 'system/dict' }, to: '/$' })
  })

  return (
    <Page>
      <PageHeader
        title={dictionaryName ? `字典项 · ${dictionaryName}` : '字典项'}
        breadcrumbTail={dictionaryName}
        back={{ label: '返回字典列表', onClick: goBack }}
        actions={
          canAdd && (
            <Button onClick={openCreate}>
              <Plus />
              新增字典项
            </Button>
          )
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='字典标签或字典值'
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
            状态
          </span>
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
              <TableHead className='w-40'>字典标签</TableHead>
              <TableHead className='w-40'>字典值</TableHead>
              <TableHead className='w-18'>排序</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead>元数据</TableHead>
              <TableHead className='w-38'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMN_COUNT}
                title='暂无字典项'
                description='可为当前字典新增第一个字典项'
              />
            ) : (
              rows.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className='font-medium'>{item.label}</TableCell>
                  <TableCell>
                    <span className='font-mono text-xs text-muted-foreground'>
                      {item.value}
                    </span>
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {item.sortOrder}
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={item.enabled ? 'success' : 'secondary'}>
                      {item.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className='line-clamp-1 font-mono text-xs text-muted-foreground'>
                      {item.metadata ? JSON.stringify(item.metadata) : '—'}
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(item.updatedAt)}
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canEdit && (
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
                            onClick={() =>
                              setPending({ item, kind: 'status' })
                            }
                          >
                            {item.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      )}
                      {canRemove && (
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
                              onClick={() =>
                                setPending({ item, kind: 'delete' })
                              }
                            >
                              删除
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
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
          page={currentPage}
          pageSize={pageSize}
          total={filtered.length}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <DictItemFormDialog
        key={dictionaryId}
        dictionaryId={dictionaryId}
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

export default SystemDictItemsPage
