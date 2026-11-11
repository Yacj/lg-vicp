import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteKnowledgeCrawlerSource,
  fetchKnowledgeCrawlerSources,
  runKnowledgeCrawlerSource,
  updateKnowledgeCrawlerSource,
} from '@/api/modules/knowledge'
import type { KnowledgeCrawlerSource } from '@/types/knowledge'
import {
  formatKnowledgeDateTime,
  knowledgeCrawlerStatusMeta,
  knowledgeDocTypeLabel,
} from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { CrawlerFormDialog } from './components/crawler-form-dialog'

const COLUMN_COUNT = 8

const ACTION_TH =
  'sticky right-0 z-30 w-52 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-52 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function KnowledgeCrawlersPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [enabledFilter, setEnabledFilter] = useState<'all' | 'true' | 'false'>(
    'all'
  )
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeCrawlerSource | null>(null)
  const [deleteTarget, setDeleteTarget] =
    useState<KnowledgeCrawlerSource | null>(null)
  const [runningId, setRunningId] = useState<string | null>(null)

  const canAdd = can(['system:knowledge:crawler:add'])
  const canEdit = can(['system:knowledge:crawler:edit'])
  const canRun = can(['system:knowledge:crawler:run'])
  const canRemove = can(['system:knowledge:crawler:remove'])

  const listQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchKnowledgeCrawlerSources(
        {
          enabled:
            enabledFilter === 'all' ? undefined : enabledFilter === 'true',
        },
        signal
      ),
    queryKey: ['knowledge-crawler-sources', enabledFilter],
  })

  const rows = listQuery.data?.items ?? []

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['knowledge-crawler-sources'] })

  const toggleMutation = useMutation({
    mutationFn: (source: KnowledgeCrawlerSource) =>
      updateKnowledgeCrawlerSource(source.id, { enabled: !source.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('状态已更新')
      await refresh()
    },
  })

  const runMutation = useMutation({
    mutationFn: async (source: KnowledgeCrawlerSource) => {
      setRunningId(source.id)
      return runKnowledgeCrawlerSource(source.id)
    },
    onError: (error) => {
      setRunningId(null)
      toast.error(errorMessage(error))
    },
    onSuccess: async (result) => {
      setRunningId(null)
      if (result.ingested) {
        toast.success(result.message || `已同步「${result.sourceName}」`)
      } else {
        toast.warning(result.message || '已检查，没有新文件')
      }
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (source: KnowledgeCrawlerSource) =>
      deleteKnowledgeCrawlerSource(source.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      await refresh()
    },
  })

  return (
    <Page>
      <PageHeader
        title='资料采集源'
        actions={
          canAdd ? (
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus />
              新增采集源
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            启用状态
          </span>
          <Select
            items={[
              { label: '全部', value: 'all' },
              { label: '已启用', value: 'true' },
              { label: '已停用', value: 'false' },
            ]}
            value={enabledFilter}
            onValueChange={(value) =>
              setEnabledFilter((value ?? 'all') as 'all' | 'true' | 'false')
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部</SelectItem>
              <SelectItem value='true'>已启用</SelectItem>
              <SelectItem value='false'>已停用</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setEnabledFilter('all')
            void listQuery.refetch()
          }}
        >
          <RotateCcw />
          重置
        </Button>
        <span className='pb-2 text-sm text-muted-foreground'>
          共 {rows.length} 个采集源
        </span>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-7xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-52'>名称</TableHead>
              <TableHead className='w-56'>站点</TableHead>
              <TableHead>下载规则</TableHead>
              <TableHead className='w-24'>资料类型</TableHead>
              <TableHead className='w-36'>最近抓取</TableHead>
              <TableHead className='w-28'>状态</TableHead>
              <TableHead className='w-56'>最近结果</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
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
                title='还没有采集源'
                description='可新增第一个站点抓取规则'
              />
            ) : (
              rows.map((source) => {
                const status = knowledgeCrawlerStatusMeta(source)
                return (
                  <TableRow key={source.id}>
                    <TableCell>
                      <div className='truncate font-medium'>{source.name}</div>
                      {source.operatorRemark && (
                        <div className='line-clamp-1 text-xs text-muted-foreground'>
                          {source.operatorRemark}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className='truncate font-mono text-xs text-muted-foreground'>
                        {source.baseUrl}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='truncate font-mono text-xs text-muted-foreground'>
                        {source.downloadUrlPattern}
                      </div>
                    </TableCell>
                    <TableCell>
                      {knowledgeDocTypeLabel(source.docType)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatKnowledgeDateTime(source.lastCrawledAt)}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={status.tone}>
                        {status.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className='line-clamp-2 text-xs text-muted-foreground'>
                        {source.lastErrorMessage || '—'}
                      </div>
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canRun && (
                          <Button
                            disabled={!source.enabled || runningId === source.id}
                            size='inline'
                            variant='link'
                            onClick={() => runMutation.mutate(source)}
                          >
                            {runningId === source.id ? '同步中…' : '同步'}
                          </Button>
                        )}
                        {canEdit && (
                          <>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => {
                                setEditing(source)
                                setFormOpen(true)
                              }}
                            >
                              编辑
                            </Button>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => toggleMutation.mutate(source)}
                            >
                              {source.enabled ? '停用' : '启用'}
                            </Button>
                          </>
                        )}
                        {canRemove && (
                          <Button
                            className='text-destructive'
                            size='inline'
                            variant='link'
                            onClick={() => setDeleteTarget(source)}
                          >
                            删除
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </PageCard>

      <CrawlerFormDialog
        open={formOpen}
        source={editing}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除采集源'
        desc={
          deleteTarget
            ? `确认删除采集源「${deleteTarget.name}」？已抓取的资料不会删除。`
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

export default KnowledgeCrawlersPage
