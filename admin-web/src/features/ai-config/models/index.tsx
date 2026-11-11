import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteAiModel,
  fetchAiModels,
  fetchAiProviders,
  testAiModel,
  updateAiModelStatus,
} from '@/api/modules/ai'
import type { AiModel, AiModelTestResult } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import {
  formatDateTime,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import {
  aiModelTestMeta,
  aiReasoningLevelLabel,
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
import { ModelFormDialog } from './components/model-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 9

const ACTION_TH = 'sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-44 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type EnabledFilter = 'all' | 'enabled' | 'disabled'

interface SearchQuery {
  enabled: EnabledFilter
  keyword: string
}

type PendingAction =
  | { kind: 'status', model: AiModel }
  | { kind: 'delete', model: AiModel }

const CHECK_LABELS = {
  connection: '接口连接',
  reasoning: '推理配置',
  text: '文本生成',
  toolCalling: '工具调用',
  vision: '图片输入',
} as const

type CheckKey = keyof typeof CHECK_LABELS

const CHECK_ORDER: CheckKey[] = [
  'connection',
  'text',
  'toolCalling',
  'reasoning',
  'vision',
]

function createSearchQuery(): SearchQuery {
  return { enabled: 'all', keyword: '' }
}

/**
 * AI 模型：维护模型身份（服务商 / modelId / 视觉 / 推理强度）与准入状态。
 * 准入检测会返回 5 项检查结果，失败项直接展示给管理员排查。
 */
export function AiModelsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can(['system:ai:model:add'])
  const canEdit = can(['system:ai:model:edit'])
  const canRemove = can(['system:ai:model:remove'])
  const canTest = can(['system:ai:model:test'])

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AiModel | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testReport, setTestReport] = useState<AiModelTestResult | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [testedModel, setTestedModel] = useState<AiModel | null>(null)

  const providersQuery = useQuery({
    queryFn: ({ signal }) => fetchAiProviders(signal),
    queryKey: ['ai-providers'],
  })
  const modelsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiModels(signal),
    queryKey: ['ai-models'],
  })

  const providers = useMemo(
    () => providersQuery.data?.items ?? [],
    [providersQuery.data]
  )
  const models = useMemo(() => modelsQuery.data?.items ?? [], [modelsQuery.data])
  const providerNameById = useMemo(
    () => new Map(providers.map((item) => [item.id, item.name])),
    [providers]
  )

  const filtered = useMemo(() => {
    const keyword = applied.keyword.trim().toLocaleLowerCase()
    return models.filter((item) => {
      if (applied.enabled !== 'all') {
        const wanted = applied.enabled === 'enabled'
        if (item.enabled !== wanted) {
          return false
        }
      }
      if (!keyword) {
        return true
      }
      const providerName =
        item.providerName ?? providerNameById.get(item.providerId) ?? ''
      return [item.displayName, item.modelId, providerName].some((value) =>
        value.toLocaleLowerCase().includes(keyword)
      )
    })
  }, [applied, models, providerNameById])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['ai-models'] })
  }

  const statusMutation = useMutation({
    mutationFn: (model: AiModel) => updateAiModelStatus(model.id, !model.enabled),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (model: AiModel) => deleteAiModel(model.id),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const runAdmissionTest = async (model: AiModel) => {
    setTestingId(model.id)
    setTestError(null)
    setTestReport(null)
    setTestedModel(model)
    try {
      const report = await testAiModel(model.id)
      setTestReport(report)
    } catch (error) {
      setTestError(resolveErrorMessage(error))
    } finally {
      setTestingId(null)
      await refresh()
    }
  }

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (model: AiModel) => {
    setEditing(model)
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
        desc: `确认删除模型「${pending.model.displayName}」吗？已绑定该模型的场景需要重新选择模型。`,
        destructive: true,
        title: '删除模型',
      }
    }
    return pending.model.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用模型「${pending.model.displayName}」吗？停用后不会再被调度。`,
          destructive: true,
          title: '停用模型',
        }
      : {
          confirmText: '启用',
          desc: `确认启用模型「${pending.model.displayName}」吗？建议先在列表中完成准入检测。`,
          destructive: false,
          title: '启用模型',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending
  const testDialogOpen = Boolean(testedModel) && (testReport !== null || testError !== null)

  const checkRows = CHECK_ORDER.map((key) => {
    const result = testReport?.checks[key]
    return {
      key,
      label: CHECK_LABELS[key],
      message: result?.message ?? '未检测',
      ok: result?.ok ?? false,
    }
  })

  return (
    <Page>
      <PageHeader
        title='模型管理'
        actions={
          <>
            <Button
              disabled={modelsQuery.isFetching}
              variant='outline'
              onClick={() => void modelsQuery.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd ? (
              <Button onClick={openCreate}>
                <Plus />
                新增模型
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
            placeholder='模型名称、服务商或模型标识'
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
              <TableHead className='w-40'>服务商</TableHead>
              <TableHead className='w-52'>显示名</TableHead>
              <TableHead className='w-52'>modelId</TableHead>
              <TableHead className='w-24'>推理强度</TableHead>
              <TableHead className='w-20'>视觉</TableHead>
              <TableHead className='w-16'>默认</TableHead>
              <TableHead className='w-20'>状态</TableHead>
              <TableHead className='w-44'>最近准入检测</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {modelsQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
            ) : modelsQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={resolveErrorMessage(modelsQuery.error)}
                variant='error'
                onRetry={() => void modelsQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='新增模型后即可在场景配置中绑定使用。'
                title='暂无模型'
                variant='empty'
              />
            ) : (
              rows.map((model) => {
                const providerName =
                  model.providerName ?? providerNameById.get(model.providerId) ?? '—'
                const testMeta = aiModelTestMeta(model.lastTestStatus)
                return (
                  <TableRow key={model.id}>
                    <TableCell className='text-sm text-muted-foreground'>
                      {providerName}
                    </TableCell>
                    <TableCell>
                      <div className='flex min-w-0 items-center gap-2'>
                        <span className='truncate text-sm text-foreground'>
                          {model.displayName}
                        </span>
                        {model.isDefault ? (
                          <Badge variant='info'>默认</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className='font-mono text-xs text-muted-foreground'>
                        {model.modelId}
                      </span>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {aiReasoningLevelLabel(model.reasoningLevel)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={model.supportsVision ? 'success' : 'secondary'}>
                        {model.supportsVision ? '支持' : '不支持'}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {model.isDefault ? '是' : '否'}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={model.enabled ? 'success' : 'secondary'}>
                        {model.enabled ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col gap-1'>
                        <Badge dot variant={testMeta.tone}>
                          {testMeta.label}
                        </Badge>
                        <span className='text-xs text-muted-foreground'>
                          {formatDateTime(model.lastTestAt)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canTest ? (
                          <Button
                            disabled={testingId !== null}
                            size='inline'
                            variant='link'
                            onClick={() => void runAdmissionTest(model)}
                          >
                            {testingId === model.id ? (
                              <Loader2 className='animate-spin' />
                            ) : null}
                            准入检测
                          </Button>
                        ) : null}
                        {canEdit ? (
                          <>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => openEdit(model)}
                            >
                              编辑
                            </Button>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => setPending({ kind: 'status', model })}
                            >
                              {model.enabled ? '停用' : '启用'}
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
                                onClick={() => setPending({ kind: 'delete', model })}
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
          isFetching={modelsQuery.isFetching}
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

      <ModelFormDialog
        model={editing}
        open={formOpen}
        providers={providers}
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
            deleteMutation.mutate(pending.model)
            return
          }
          statusMutation.mutate(pending.model)
        }}
      />

      <Dialog
        open={testDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setTestReport(null)
            setTestError(null)
            setTestedModel(null)
          }
        }}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>模型准入检测</DialogTitle>
            <DialogDescription>
              {testedModel ? testedModel.displayName : ''}
              {testReport ? (testReport.ok ? ' · 全部必需能力正常' : ' · 存在未通过项') : ''}
            </DialogDescription>
          </DialogHeader>

          {testError ? (
            <div className='rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-sm text-destructive'>
              {testError}
            </div>
          ) : null}

          {testReport ? (
            <>
              <div
                className={
                  testReport.ok
                    ? 'rounded-md border border-success-border bg-success-bg px-3 py-2 text-sm text-success'
                    : 'rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning'
                }
              >
                {testReport.message}
              </div>
              <ul className='grid gap-2'>
                {checkRows.map((row) => (
                  <li
                    className='flex items-start justify-between gap-3 rounded-md border border-split px-3 py-2'
                    key={row.key}
                  >
                    <div className='min-w-0'>
                      <p className='text-sm text-foreground'>{row.label}</p>
                      <p className='text-xs break-words text-muted-foreground'>
                        {row.message}
                      </p>
                    </div>
                    <Badge variant={row.ok ? 'success' : 'destructive-soft'}>
                      {row.ok ? '通过' : '未通过'}
                    </Badge>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => {
                setTestReport(null)
                setTestError(null)
                setTestedModel(null)
              }}
            >
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

export default AiModelsPage
