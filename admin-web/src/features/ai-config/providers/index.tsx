import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteAiProvider,
  fetchAiProviders,
  testAiProviderConnection,
  updateAiProviderStatus,
} from '@/api/modules/ai'
import type { AiProvider } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import {
  formatDateTime,
  formatDuration,
  resolveErrorMessage,
  startTimer,
} from '@/features/ai-config/lib/format'
import { aiProviderTestMeta } from '@/features/ai-config/lib/labels'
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
import { ProviderFormDialog } from './components/provider-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 8

const ACTION_TH = 'sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-44 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type EnabledFilter = 'all' | 'enabled' | 'disabled'

interface SearchQuery {
  enabled: EnabledFilter
  keyword: string
}

type PendingAction =
  | { kind: 'status', provider: AiProvider }
  | { kind: 'delete', provider: AiProvider }

interface TestOutcome {
  durationMs: number
  message: string
  providerName: string
  response?: string
  success: boolean
}

function createSearchQuery(): SearchQuery {
  return { enabled: 'all', keyword: '' }
}

/**
 * AI 服务商：维护 OpenAI 兼容服务商的地址、密钥与连通性。
 * 列表响应恒为脱敏视图（apiKeyMasked / hasApiKey），编辑时不回显明文。
 */
export function AiProvidersPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can(['system:ai:provider:add'])
  const canEdit = can(['system:ai:provider:edit'])
  const canRemove = can(['system:ai:provider:remove'])
  const canTest = can(['system:ai:provider:test'])

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AiProvider | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<TestOutcome | null>(null)

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchAiProviders(signal),
    queryKey: ['ai-providers'],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])

  const filtered = useMemo(() => {
    const keyword = applied.keyword.trim().toLocaleLowerCase()
    return items.filter((item) => {
      if (applied.enabled !== 'all') {
        const wanted = applied.enabled === 'enabled'
        if (item.enabled !== wanted) {
          return false
        }
      }
      if (!keyword) {
        return true
      }
      return [item.name, item.code ?? '', item.baseUrl].some((value) =>
        value.toLocaleLowerCase().includes(keyword)
      )
    })
  }, [applied, items])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['ai-providers'] })

  const statusMutation = useMutation({
    mutationFn: (provider: AiProvider) =>
      updateAiProviderStatus(provider.id, !provider.enabled),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (provider: AiProvider) => deleteAiProvider(provider.id),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const runConnectionTest = async (provider: AiProvider) => {
    setTestingId(provider.id)
    const elapsed = startTimer()
    try {
      const result = await testAiProviderConnection(provider.id)
      setOutcome({
        durationMs: elapsed(),
        message: result.message || result.response,
        providerName: provider.name,
        response: result.response,
        success: true,
      })
    } catch (error) {
      setOutcome({
        durationMs: elapsed(),
        message: resolveErrorMessage(error),
        providerName: provider.name,
        success: false,
      })
    } finally {
      setTestingId(null)
      await refresh()
    }
  }

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (provider: AiProvider) => {
    setEditing(provider)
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
        desc: `确认删除服务商「${pending.provider.name}」吗？该服务商下的模型将无法继续调用。`,
        destructive: true,
        title: '删除服务商',
      }
    }
    return pending.provider.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用服务商「${pending.provider.name}」吗？停用后其下模型不再参与调度。`,
          destructive: true,
          title: '停用服务商',
        }
      : {
          confirmText: '启用',
          desc: `确认启用服务商「${pending.provider.name}」吗？`,
          destructive: false,
          title: '启用服务商',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='服务商管理'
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
                新增服务商
              </Button>
            ) : null}
          </>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-60'
            placeholder='服务商名称、编码或 API 地址'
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
              <TableHead className='w-56'>服务商</TableHead>
              <TableHead className='w-32'>编码</TableHead>
              <TableHead className='w-64'>BaseURL</TableHead>
              <TableHead className='w-44'>API Key</TableHead>
              <TableHead className='w-20'>优先级</TableHead>
              <TableHead className='w-44'>最近测试</TableHead>
              <TableHead className='w-20'>启用</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
            ) : listQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={resolveErrorMessage(listQuery.error)}
                variant='error'
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='新增服务商后即可配置模型与场景调度。'
                title='暂无服务商'
                variant='empty'
              />
            ) : (
              rows.map((provider) => {
                const testMeta = aiProviderTestMeta(provider.lastTestStatus)
                return (
                  <TableRow key={provider.id}>
                    <TableCell>
                      <div className='min-w-0'>
                        <p className='truncate text-sm text-foreground'>{provider.name}</p>
                        <p className='truncate text-xs text-muted-foreground'>
                          {provider.description || 'OpenAI 兼容'}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className='font-mono text-xs text-muted-foreground'>
                        {provider.code || '—'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span
                        className='block max-w-60 truncate font-mono text-xs text-muted-foreground'
                        title={provider.baseUrl}
                      >
                        {provider.baseUrl}
                      </span>
                    </TableCell>
                    <TableCell>
                      {provider.apiKeyMasked ? (
                        <span className='font-mono text-xs text-muted-foreground'>
                          {provider.apiKeyMasked}
                        </span>
                      ) : (
                        <Badge variant='warning'>未配置</Badge>
                      )}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground tabular-nums'>
                      {provider.priority ?? '—'}
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col gap-1'>
                        <Badge dot variant={testMeta.tone}>
                          {testMeta.label}
                        </Badge>
                        <span className='text-xs text-muted-foreground'>
                          {formatDateTime(provider.lastTestAt)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={provider.enabled ? 'success' : 'secondary'}>
                        {provider.enabled ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canTest ? (
                          <Button
                            disabled={testingId !== null}
                            size='inline'
                            variant='link'
                            onClick={() => void runConnectionTest(provider)}
                          >
                            {testingId === provider.id ? (
                              <Loader2 className='animate-spin' />
                            ) : null}
                            测试连接
                          </Button>
                        ) : null}
                        {canEdit ? (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(provider)}
                          >
                            编辑
                          </Button>
                        ) : null}
                        {canEdit ? (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => setPending({ kind: 'status', provider })}
                          >
                            {provider.enabled ? '停用' : '启用'}
                          </Button>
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
                                onClick={() =>
                                  setPending({ kind: 'delete', provider })
                                }
                              >
                                删除
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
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

      <ProviderFormDialog
        open={formOpen}
        provider={editing}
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
            deleteMutation.mutate(pending.provider)
            return
          }
          statusMutation.mutate(pending.provider)
        }}
      />

      <Dialog open={Boolean(outcome)} onOpenChange={(open) => !open && setOutcome(null)}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {outcome?.success ? '连接测试成功' : '连接测试失败'}
            </DialogTitle>
            <DialogDescription>
              {outcome
                ? `${outcome.providerName} · 耗时 ${formatDuration(outcome.durationMs)}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {outcome ? (
            <div className='grid gap-3'>
              <div
                className={
                  outcome.success
                    ? 'rounded-md border border-success-border bg-success-bg px-3 py-2 text-sm text-success'
                    : 'rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-sm text-destructive'
                }
              >
                {outcome.message}
              </div>
              {outcome.success && outcome.response ? (
                <div className='grid gap-1.5'>
                  <span className='text-sm font-medium text-foreground'>返回内容</span>
                  <pre className='max-h-60 overflow-auto rounded-md bg-fill px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground'>
                    {outcome.response}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant='outline' onClick={() => setOutcome(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

export default AiProvidersPage
