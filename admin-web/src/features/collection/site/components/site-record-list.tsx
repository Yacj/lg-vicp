import { Globe } from 'lucide-react'
import {
  formatDateTime,
  siteReviewStatusMeta,
} from '@/lib/collection'
import { ListSkeleton, ListState } from '@/components/list-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { SiteRecord, SiteTaskListItem } from '@/types/collection'

type SiteRecordListProps = {
  records: SiteRecord[]
  tasks: SiteTaskListItem[]
  isPending: boolean
  isError: boolean
  canDelete: boolean
  selectable: boolean
  selectedIds: ReadonlySet<string>
  onToggleSelect: (id: string, checked: boolean) => void
  onRetry: () => void
  onOpenDetail: (record: SiteRecord) => void
  onDelete: (record: SiteRecord) => void
}

const MAX_KEYWORD_TAGS = 3

/** 采集结果卡片流：版式对齐标讯列表，字段来自真实采集记录 */
export function SiteRecordList({
  records,
  tasks,
  isPending,
  isError,
  canDelete,
  selectable,
  selectedIds,
  onToggleSelect,
  onRetry,
  onOpenDetail,
  onDelete,
}: SiteRecordListProps) {
  if (isPending) return <ListSkeleton rows={4} />
  if (isError) {
    return (
      <ListState
        description='请检查网络或权限后重试'
        variant='error'
        onRetry={onRetry}
      />
    )
  }
  if (records.length === 0) {
    return (
      <ListState
        description='调整筛选条件，或在「配置数据源」中新增要采集的网站'
        title='暂无采集记录'
        variant='empty'
      />
    )
  }

  const taskNames = new Map(tasks.map((task) => [task.id, task.name]))

  return (
    <ul className='divide-y divide-split'>
      {records.map((record) => {
        const keywords = record.keywords ?? []
        const extra = keywords.length - MAX_KEYWORD_TAGS
        const review = siteReviewStatusMeta[record.reviewStatus]
        const sourceName =
          record.taskName ??
          (record.taskId ? (taskNames.get(record.taskId) ?? null) : null)

        return (
          <li
            className='relative px-4 py-4 before:absolute before:inset-y-4 before:start-0 before:w-0.5 before:rounded-full before:bg-primary'
            key={record.id}
          >
            <div className='flex items-start justify-between gap-4'>
              <div className='flex min-w-0 items-start gap-2'>
                {selectable ? (
                  <Checkbox
                    aria-label={`选择「${record.title}」`}
                    checked={selectedIds.has(record.id)}
                    className='mt-1.5'
                    onCheckedChange={(checked) =>
                      onToggleSelect(record.id, checked === true)
                    }
                  />
                ) : null}
                <h3 className='line-clamp-1 min-w-0 text-base leading-6 font-medium text-foreground'>
                  {record.title}
                </h3>
              </div>
              <div className='flex shrink-0 items-center gap-3'>
                <Button
                  size='inline'
                  variant='link'
                  onClick={() => onOpenDetail(record)}
                >
                  查看详情
                </Button>
                {canDelete ? (
                  <Button
                    aria-label={`删除「${record.title}」`}
                    className='text-destructive hover:text-destructive/80'
                    size='inline'
                    variant='link'
                    onClick={() => onDelete(record)}
                  >
                    删除
                  </Button>
                ) : null}
              </div>
            </div>

            {record.summary ? (
              <p className='mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground'>
                {record.summary}
              </p>
            ) : null}

            <div className='mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-muted-foreground'>
              <div className='flex flex-wrap items-center gap-x-3 gap-y-1.5'>
                <Badge dot variant={review.tone}>
                  {review.label}
                </Badge>
                {record.runStatus === 'FAILED' ? (
                  <Badge variant='destructive-soft'>采集失败</Badge>
                ) : null}
                {keywords.slice(0, MAX_KEYWORD_TAGS).map((keyword) => (
                  <Badge key={keyword} variant='outline'>
                    {keyword}
                  </Badge>
                ))}
                {extra > 0 ? (
                  <Tooltip>
                    <TooltipTrigger render={<Badge variant='outline' />}>
                      +{extra}
                    </TooltipTrigger>
                    <TooltipContent className='max-w-64' side='top'>
                      {keywords.slice(MAX_KEYWORD_TAGS).join('、')}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
                <span>发布时间 {formatDateTime(record.publishedAt)}</span>
                <span>采集时间 {formatDateTime(record.collectedAt)}</span>
              </div>

              <span className='inline-flex items-center gap-1 text-fg-tertiary'>
                <Globe className='size-3' />
                来源：{sourceName ?? '未知数据源'}
              </span>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
