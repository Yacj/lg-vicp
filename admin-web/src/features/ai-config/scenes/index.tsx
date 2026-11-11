import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RotateCcw, Settings2 } from 'lucide-react'
import {
  fetchAiModels,
  fetchAiPrompts,
  fetchAiSceneBindings,
} from '@/api/modules/ai'
import type { AiSceneBinding } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  aiSceneDescription,
  aiSceneLabel,
} from '@/features/ai-config/lib/labels'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { SceneFormDialog } from './components/scene-form-dialog'

const COLUMN_COUNT = 7
const PAGE_SIZE = 20

const ACTION_TH = 'sticky right-0 z-30 w-24 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-24 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

const CAPABILITY_ITEMS = [
  { key: 'allowReasoning', label: '深度思考' },
  { key: 'requireProject', label: '必须关联项目' },
  { key: 'allowFileUpload', label: '文件上传' },
  { key: 'allowKnowledgeSearch', label: '知识检索' },
  { key: 'allowTools', label: '工具调用' },
] as const

/**
 * 场景绑定：场景由后端固定提供，不可增删。
 * 这里只调整每个场景的主/推理/兜底模型、提示词模板、能力开关与采样参数。
 */
export function AiScenesPage() {
  const { can } = usePermissions()
  const canEdit = can(['system:ai:scene:edit'])

  const [editing, setEditing] = useState<AiSceneBinding | null>(null)
  const [page, setPage] = useState(1)

  const bindingsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiSceneBindings(signal),
    queryKey: ['ai-scene-bindings'],
  })
  const modelsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiModels(signal),
    queryKey: ['ai-models'],
  })
  const promptsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiPrompts(signal),
    queryKey: ['ai-prompts'],
  })

  const bindings = useMemo(
    () =>
      [...(bindingsQuery.data?.items ?? [])].sort(
        (left, right) => (left.sort ?? 0) - (right.sort ?? 0)
      ),
    [bindingsQuery.data]
  )
  const models = useMemo(() => modelsQuery.data?.items ?? [], [modelsQuery.data])
  const prompts = useMemo(
    () => promptsQuery.data?.items ?? [],
    [promptsQuery.data]
  )

  const totalPages = Math.max(1, Math.ceil(bindings.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const rows = bindings.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  return (
    <Page>
      <PageHeader
        title='场景配置'
        actions={
          <Button
            disabled={bindingsQuery.isFetching}
            variant='outline'
            onClick={() => void bindingsQuery.refetch()}
          >
            <RotateCcw />
            刷新
          </Button>
        }
      />

      <PageCard className='px-4 py-3 text-sm text-muted-foreground'>
        场景由系统内置，无法新增或删除。停用场景后，该能力的新请求会返回配置未启用。
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-64'>场景</TableHead>
              <TableHead className='w-40'>主模型</TableHead>
              <TableHead className='w-40'>推理模型</TableHead>
              <TableHead className='w-40'>兜底模型</TableHead>
              <TableHead className='w-72'>能力</TableHead>
              <TableHead className='w-20'>状态</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bindingsQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : bindingsQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={resolveErrorMessage(bindingsQuery.error)}
                variant='error'
                onRetry={() => void bindingsQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='等待加载系统内置场景'
                title='暂无场景'
                variant='empty'
              />
            ) : (
              rows.map((binding) => (
                <TableRow key={binding.id}>
                  <TableCell>
                    <div className='min-w-0'>
                      <p className='truncate text-sm text-foreground'>
                        {aiSceneLabel(binding.scene)}
                      </p>
                      <p className='truncate text-xs text-muted-foreground'>
                        {binding.description || aiSceneDescription(binding.scene)}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {binding.defaultModelName || '未绑定'}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {binding.reasoningModelName || '—'}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {binding.fallbackModelName || '—'}
                  </TableCell>
                  <TableCell>
                    <div className='flex flex-wrap gap-1'>
                      {CAPABILITY_ITEMS.filter((item) => binding[item.key]).map(
                        (item) => (
                          <Badge key={item.key} variant='secondary'>
                            {item.label}
                          </Badge>
                        )
                      )}
                      {CAPABILITY_ITEMS.every((item) => !binding[item.key]) ? (
                        <span className='text-xs text-muted-foreground'>全部关闭</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={binding.enabled ? 'success' : 'secondary'}>
                      {binding.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    {canEdit ? (
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => setEditing(binding)}
                      >
                        <Settings2 />
                        配置
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={bindingsQuery.isFetching}
          page={currentPage}
          pageSize={PAGE_SIZE}
          total={bindings.length}
          onPageChange={setPage}
        />
      </PageCard>

      <SceneFormDialog
        binding={editing}
        models={models}
        open={Boolean(editing)}
        prompts={prompts}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null)
          }
        }}
      />
    </Page>
  )
}

export default AiScenesPage
