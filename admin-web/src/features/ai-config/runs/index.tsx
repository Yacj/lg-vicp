import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { fetchPlatformConversations } from '@/api/modules/ai'
import type { AiClientApp, AiConversationStatus, AiScene } from '@/types/ai'
import { formatDateTime, resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  aiClientAppLabel,
  aiConversationStatusMeta,
  aiSceneLabel,
  AI_CLIENT_APP_OPTIONS,
  AI_SCENE_META,
  AI_SCENE_VALUES,
} from '@/features/ai-config/lib/labels'
import {
  AI_RUN_DETAIL_ROUTE,
  useLooseNavigate,
} from '@/features/ai-config/lib/navigation'
import { usePageState } from '@/hooks/use-page-state'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH = 'sticky right-0 z-30 w-28 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-28 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type SceneFilter = 'all' | AiScene
type ClientFilter = 'all' | AiClientApp
type StatusFilter = 'all' | AiConversationStatus

interface SearchQuery {
  clientApp: ClientFilter
  keyword: string
  scene: SceneFilter
  status: StatusFilter
}

function createSearchQuery(): SearchQuery {
  return { clientApp: 'all', keyword: '', scene: 'all', status: 'active' }
}

/**
 * AI 运行记录：按会话维度排查 AI 运行结果。
 * 列表字段对齐运营会话接口（fetchPlatformConversations），详情页展示消息、检索与工具调用。
 */
export function AiRunsPage() {
  const navigate = useLooseNavigate()

  const [draft, setDraft] = usePageState<SearchQuery>(
    'ai-config.runs.draft',
    createSearchQuery
  )
  const [applied, setApplied] = usePageState<SearchQuery>(
    'ai-config.runs.applied',
    createSearchQuery
  )
  const [page, setPage] = usePageState('ai-config.runs.page', 1)
  const [pageSize, setPageSize] = usePageState(
    'ai-config.runs.pageSize',
    PAGE_SIZE
  )

  const listQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPlatformConversations(
        {
          clientApp: applied.clientApp === 'all' ? undefined : applied.clientApp,
          keyword: applied.keyword.trim() || undefined,
          page,
          pageSize,
          scene: applied.scene === 'all' ? undefined : applied.scene,
          status: applied.status === 'all' ? undefined : applied.status,
        },
        signal
      ),
    queryKey: ['ai-platform-conversations', applied, page, pageSize],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const total = listQuery.data?.total ?? 0

  const openDetail = (id: string) => {
    void navigate({ params: { id }, to: AI_RUN_DETAIL_ROUTE })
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

  return (
    <Page>
      <PageHeader
        title='AI 运行记录'
        actions={
          <Button
            disabled={listQuery.isFetching}
            variant='outline'
            onClick={() => void listQuery.refetch()}
          >
            <RotateCcw />
            刷新
          </Button>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-56'
            placeholder='会话标题'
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
          <span className='text-sm leading-5 font-medium text-foreground'>场景</span>
          <Select
            items={[{ label: '全部场景', value: 'all' }, ...AI_SCENE_VALUES.map((value) => ({
              label: AI_SCENE_META[value].label,
              value,
            }))]}
            value={draft.scene}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                scene: (value ?? 'all') as SceneFilter,
              }))
            }
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部场景</SelectItem>
              {AI_SCENE_VALUES.map((value) => (
                <SelectItem key={value} value={value}>
                  {AI_SCENE_META[value].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>客户端</span>
          <Select
            items={[{ label: '全部客户端', value: 'all' }, ...AI_CLIENT_APP_OPTIONS]}
            value={draft.clientApp}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                clientApp: (value ?? 'all') as ClientFilter,
              }))
            }
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部客户端</SelectItem>
              {AI_CLIENT_APP_OPTIONS.map((option) => (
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
              { label: '正常', value: 'active' },
              { label: '已删除', value: 'deleted' },
            ]}
            value={draft.status}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                status: (value ?? 'all') as StatusFilter,
              }))
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              <SelectItem value='active'>正常</SelectItem>
              <SelectItem value='deleted'>已删除</SelectItem>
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
          scrollRestoreKey='ai-config.runs.scroll'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-72'>标题</TableHead>
              <TableHead className='w-40'>用户</TableHead>
              <TableHead className='w-32'>场景</TableHead>
              <TableHead className='w-36'>客户端</TableHead>
              <TableHead className='w-20'>消息数</TableHead>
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
                description='暂无符合条件的会话运行记录'
                title='暂无运行记录'
                variant='empty'
              />
            ) : (
              items.map((item) => {
                const statusMeta = aiConversationStatusMeta(
                  item.conversation.status
                )
                return (
                  <TableRow
                    className='cursor-pointer'
                    key={item.conversation.id}
                    onClick={() => openDetail(item.conversation.id)}
                  >
                    <TableCell>
                      <div className='min-w-0'>
                        <p className='truncate text-sm text-foreground'>
                          {item.conversation.title || '未命名会话'}
                        </p>
                        <p className='truncate text-xs text-muted-foreground'>
                          {item.project ? item.project.name : '未关联项目'}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className='truncate text-sm text-foreground'>
                        {item.user.displayName}
                      </p>
                      <p className='truncate text-xs text-muted-foreground'>
                        {item.user.phone || '—'}
                      </p>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {aiSceneLabel(item.conversation.scene)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {aiClientAppLabel(item.conversation.clientApp)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground tabular-nums'>
                      {item.messageCount}
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-2'>
                        <span className='text-sm text-muted-foreground'>
                          {formatDateTime(item.conversation.updatedAt)}
                        </span>
                        {item.conversation.status === 'active' ? null : (
                          <Badge variant={statusMeta.tone}>{statusMeta.label}</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <Button
                        size='inline'
                        variant='link'
                        onClick={(event) => {
                          event.stopPropagation()
                          openDetail(item.conversation.id)
                        }}
                      >
                        查看详情
                        <ChevronRight />
                      </Button>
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
    </Page>
  )
}

export default AiRunsPage
