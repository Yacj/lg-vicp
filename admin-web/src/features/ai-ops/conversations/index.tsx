import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type {
  AiClientApp,
  AiConversationStatus,
  AiScene,
  PlatformConversationItem,
} from '@/types/ai'
import { BusinessError, HttpRequestError } from '@/types/error'
import { RotateCcw } from 'lucide-react'
import { fetchPlatformConversations } from '@/api/modules/ai'
import { getAiSceneLabel } from '@/lib/project'
import { usePermissions } from '@/hooks/use-permissions'
import { usePageState } from '@/hooks/use-page-state'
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
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { AI_SCENE_OPTIONS, clientAppLabel, formatDateTime } from '../lib/labels'

const PAGE_SIZE = 20
const COLUMN_COUNT = 8

const ACTION_TH = 'sticky right-0 z-30 w-20 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-20 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

const CLIENT_APP_OPTIONS: { label: string; value: AiClientApp }[] = [
  { label: 'PC AI 工作台', value: 'pc_ai' },
  { label: 'B 端管理台', value: 'b_admin' },
  { label: 'C 端应用', value: 'c_app' },
]

const STATUS_OPTIONS: { label: string; value: AiConversationStatus }[] = [
  { label: '正常', value: 'active' },
  { label: '已删除', value: 'deleted' },
]

interface Filters {
  keyword: string
  scene: 'all' | AiScene
  clientApp: 'all' | AiClientApp
  status: 'all' | AiConversationStatus
}

const EMPTY_FILTERS: Filters = {
  clientApp: 'all',
  keyword: '',
  scene: 'all',
  status: 'all',
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * AI 会话运营列表。
 *
 * 服务端分页 + 服务端筛选（关键词匹配标题/用户/项目名，其余为精确匹配）。
 * 模型与时间范围筛选后端未提供查询参数，页面不做假筛选。
 */
export function AiOpsConversationsPage() {
  const { can } = usePermissions()
  const navigate = useNavigate()

  const [draft, setDraft] = usePageState<Filters>(
    'ai-ops.conversations.draft',
    EMPTY_FILTERS
  )
  const [filters, setFilters] = usePageState<Filters>(
    'ai-ops.conversations.filters',
    EMPTY_FILTERS
  )
  const [page, setPage] = usePageState('ai-ops.conversations.page', 1)
  const [pageSize, setPageSize] = usePageState(
    'ai-ops.conversations.pageSize',
    PAGE_SIZE
  )

  const canView = can(['system:ai:conversation:list'])

  const query = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPlatformConversations(
        {
          clientApp:
            filters.clientApp === 'all' ? undefined : filters.clientApp,
          keyword: filters.keyword.trim() || undefined,
          page,
          pageSize,
          scene: filters.scene === 'all' ? undefined : filters.scene,
          status: filters.status === 'all' ? undefined : filters.status,
        },
        signal
      ),
    queryKey: ['ai-ops-conversations', filters, page, pageSize],
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0

  const applySearch = () => {
    setFilters({
      clientApp: draft.clientApp,
      keyword: draft.keyword.trim(),
      scene: draft.scene,
      status: draft.status,
    })
    setPage(1)
  }

  const resetSearch = () => {
    setDraft(EMPTY_FILTERS)
    setFilters(EMPTY_FILTERS)
    setPage(1)
  }

  const openDetail = (item: PlatformConversationItem) => {
    // 列表路由由路由层补充，这里用完整 href 跳转，避免依赖尚未生成的路由树类型
    void navigate({
      href: `/ai-ops/conversations/${encodeURIComponent(item.conversation.id)}`,
    })
  }

  return (
    <Page>
      <PageHeader
        title='会话运营'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='会话标题、用户或项目'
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
            场景
          </span>
          <Select
            items={[{ label: '全部场景', value: 'all' }, ...AI_SCENE_OPTIONS]}
            value={draft.scene}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                scene: (value ?? 'all') as Filters['scene'],
              }))
            }
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部场景</SelectItem>
              {AI_SCENE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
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
            items={[{ label: '全部状态', value: 'all' }, ...STATUS_OPTIONS]}
            value={draft.status}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                status: (value ?? 'all') as Filters['status'],
              }))
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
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

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          scrollRestoreKey='ai-ops.conversations.scroll'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-64'>会话标题</TableHead>
              <TableHead className='w-40'>用户</TableHead>
              <TableHead className='w-28'>场景</TableHead>
              <TableHead className='w-32'>客户端</TableHead>
              <TableHead className='w-40'>项目</TableHead>
              <TableHead className='w-20'>消息数</TableHead>
              <TableHead className='w-40'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : query.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                description={errorMessage(query.error)}
                onRetry={() => void query.refetch()}
              />
            ) : items.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMN_COUNT}
                title='暂无会话'
                description='没有符合筛选条件的 AI 会话记录'
              />
            ) : (
              items.map((item) => (
                <TableRow key={item.conversation.id}>
                  <TableCell>
                    <div className='flex items-center gap-2'>
                      <span className='line-clamp-1 font-medium text-foreground'>
                        {item.conversation.title || '未命名会话'}
                      </span>
                      {item.conversation.isPinned ? (
                        <Badge variant='info'>置顶</Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='flex flex-col leading-5'>
                      <span className='line-clamp-1 text-foreground'>
                        {item.user.displayName}
                      </span>
                      <span className='text-xs text-muted-foreground'>
                        {item.user.phone ?? '未绑定手机号'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {getAiSceneLabel(item.conversation.scene)}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {clientAppLabel(item.conversation.clientApp)}
                  </TableCell>
                  <TableCell>
                    <span className='line-clamp-1 text-sm text-muted-foreground'>
                      {item.project?.name ?? '未关联项目'}
                    </span>
                  </TableCell>
                  <TableCell className='text-sm text-foreground tabular-nums'>
                    {item.messageCount}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(item.conversation.updatedAt)}
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    {canView ? (
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => openDetail(item)}
                      >
                        查看
                      </Button>
                    ) : (
                      <span className='text-sm text-muted-foreground'>—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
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
      </PageCard>
    </Page>
  )
}

export default AiOpsConversationsPage
