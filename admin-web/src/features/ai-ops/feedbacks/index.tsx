import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { AiFeedbackItem, AiFeedbackReaction, AiScene } from '@/types/ai'
import { BusinessError, HttpRequestError } from '@/types/error'
import { RotateCcw } from 'lucide-react'
import { fetchPlatformFeedbacks } from '@/api/modules/ai'
import { getAiSceneLabel } from '@/lib/project'
import { usePermissions } from '@/hooks/use-permissions'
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
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import {
  AI_SCENE_OPTIONS,
  feedbackReactionLabel,
  formatDateTime,
  summarizeText,
} from '../lib/labels'
import { FeedbackDetailDialog } from './components/feedback-detail-dialog'
import { HandleFeedbackDialog } from './components/handle-feedback-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 8

const ACTION_TH = 'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

const REACTION_OPTIONS: { label: string; value: AiFeedbackReaction }[] = [
  { label: '点赞', value: 'LIKE' },
  { label: '点踩', value: 'DISLIKE' },
]

interface Filters {
  reaction: 'all' | AiFeedbackReaction
  scene: 'all' | AiScene
}

const EMPTY_FILTERS: Filters = { reaction: 'all', scene: 'all' }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * AI 回答反馈分析。
 *
 * 服务端分页；处理动作只写入处理备注与处理人/时间，后端没有「处理中」中间态。
 */
export function AiOpsFeedbacksPage() {
  const { can } = usePermissions()
  const navigate = useNavigate()

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [handling, setHandling] = useState<AiFeedbackItem | null>(null)
  const [viewing, setViewing] = useState<AiFeedbackItem | null>(null)

  const canList = can(['system:ai:feedback:list'])
  const canHandle = can(['system:ai:feedback:handle'])

  const query = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPlatformFeedbacks(
        {
          page,
          pageSize,
          reaction: filters.reaction === 'all' ? undefined : filters.reaction,
          scene: filters.scene === 'all' ? undefined : filters.scene,
        },
        signal
      ),
    queryKey: ['ai-ops-feedbacks', filters, page, pageSize],
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0

  const openConversation = (item: AiFeedbackItem) => {
    // 路由由路由层补充，这里用完整 href 跳转
    void navigate({
      href: `/ai-ops/conversations/${encodeURIComponent(item.conversation.id)}`,
    })
  }

  return (
    <Page>
      <PageHeader
        title='反馈分析'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            反应
          </span>
          <Select
            items={[{ label: '全部反应', value: 'all' }, ...REACTION_OPTIONS]}
            value={filters.reaction}
            onValueChange={(value) => {
              setFilters((prev) => ({
                ...prev,
                reaction: (value ?? 'all') as Filters['reaction'],
              }))
              setPage(1)
            }}
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部反应</SelectItem>
              {REACTION_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            场景
          </span>
          <Select
            items={[{ label: '全部场景', value: 'all' }, ...AI_SCENE_OPTIONS]}
            value={filters.scene}
            onValueChange={(value) => {
              setFilters((prev) => ({
                ...prev,
                scene: (value ?? 'all') as Filters['scene'],
              }))
              setPage(1)
            }}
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

        <Button
          variant='outline'
          onClick={() => {
            setFilters(EMPTY_FILTERS)
            setPage(1)
          }}
        >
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
              <TableHead className='w-20'>反应</TableHead>
              <TableHead className='w-64'>反馈内容</TableHead>
              <TableHead className='w-64'>关联回答</TableHead>
              <TableHead className='w-36'>用户</TableHead>
              <TableHead className='w-28'>场景</TableHead>
              <TableHead className='w-40'>反馈时间</TableHead>
              <TableHead className='w-44'>处理状态</TableHead>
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
                title='暂无反馈'
                description='没有符合筛选条件的 AI 回答反馈'
              />
            ) : (
              items.map((item) => (
                <TableRow key={item.feedback.id}>
                  <TableCell>
                    <Badge
                      variant={
                        item.feedback.reaction === 'LIKE'
                          ? 'success'
                          : 'warning'
                      }
                    >
                      {feedbackReactionLabel(item.feedback.reaction)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className='grid gap-1'>
                      <p className='line-clamp-2 text-sm leading-5 text-foreground'>
                        {item.feedback.content || '（无文字反馈）'}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className='line-clamp-2 text-sm leading-5 text-muted-foreground'>
                      {summarizeText(item.message.content, 60)}
                    </p>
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
                    {formatDateTime(item.feedback.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className='grid gap-0.5'>
                      <Badge
                        variant={
                          item.feedback.handledAt ? 'success' : 'warning'
                        }
                      >
                        {item.feedback.handledAt ? '已处理' : '待处理'}
                      </Badge>
                    </div>
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canHandle && !item.feedback.handledAt ? (
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => setHandling(item)}
                        >
                          处理
                        </Button>
                      ) : null}
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => setViewing(item)}
                      >
                        详情
                      </Button>
                      {canList ? (
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => openConversation(item)}
                        >
                          会话
                        </Button>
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

      <HandleFeedbackDialog
        key={handling?.feedback.id ?? 'handle-feedback'}
        feedback={handling}
        open={handling !== null}
        onOpenChange={(next) => {
          if (!next) {
            setHandling(null)
          }
        }}
      />

      <FeedbackDetailDialog
        item={viewing}
        open={viewing !== null}
        onOpenChange={(next) => {
          if (!next) {
            setViewing(null)
          }
        }}
      />
    </Page>
  )
}

export default AiOpsFeedbacksPage
