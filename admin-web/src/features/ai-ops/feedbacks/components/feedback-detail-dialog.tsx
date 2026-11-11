import type { AiFeedbackItem } from '@/types/ai'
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
  feedbackReactionLabel,
  formatDateTime,
  formatDuration,
} from '../../lib/labels'

export interface FeedbackDetailDialogProps {
  item: AiFeedbackItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 反馈详情：反馈内容、关联消息正文与模型指标、处理信息。 */
export function FeedbackDetailDialog({
  item,
  open,
  onOpenChange,
}: FeedbackDetailDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>反馈详情</DialogTitle>
          <DialogDescription>
            {item
              ? `${item.user.displayName} · ${formatDateTime(item.feedback.createdAt)}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        {item ? (
          <div className='flex max-h-[70vh] flex-col gap-3 overflow-y-auto'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge
                variant={
                  item.feedback.reaction === 'LIKE' ? 'success' : 'warning'
                }
              >
                {feedbackReactionLabel(item.feedback.reaction)}
              </Badge>
              <Badge
                variant={item.feedback.handledAt ? 'outline' : 'secondary'}
              >
                {item.feedback.handledAt ? '已处理' : '待处理'}
              </Badge>
              {item.feedback.tags.map((tag) => (
                <Badge key={tag} variant='secondary'>
                  {tag}
                </Badge>
              ))}
            </div>

            <div className='grid gap-1'>
              <span className='text-xs leading-5 text-muted-foreground'>
                反馈内容
              </span>
              <p className='text-sm leading-6 break-words whitespace-pre-wrap text-foreground'>
                {item.feedback.content || '（用户未填写文字反馈）'}
              </p>
            </div>

            <div className='grid gap-1.5 rounded-md border border-split bg-fill/40 p-3'>
              <span className='text-xs leading-5 font-medium text-foreground'>
                关联回答
              </span>
              <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground'>
                <span>
                  {[item.message.provider, item.message.model]
                    .filter(Boolean)
                    .join(' / ') || '未知模型'}
                </span>
                <span>
                  Token {item.message.tokenInput ?? '—'} /{' '}
                  {item.message.tokenOutput ?? '—'}
                </span>
                <span>耗时 {formatDuration(item.message.durationMs)}</span>
                <span>{formatDateTime(item.message.createdAt)}</span>
              </div>
              <p className='max-h-64 overflow-y-auto text-sm leading-6 break-words whitespace-pre-wrap text-foreground'>
                {item.message.content || '（无回答内容）'}
              </p>
            </div>

            {item.feedback.handledAt ? (
              <div className='grid gap-1 rounded-md border border-split p-3'>
                <span className='text-xs leading-5 font-medium text-foreground'>
                  处理信息
                </span>
                <span className='text-xs leading-5 text-muted-foreground'>
                  处理人 {item.feedback.handledById ?? '—'} · 处理时间{' '}
                  {formatDateTime(item.feedback.handledAt)}
                </span>
                <span className='text-sm leading-6 break-words text-foreground'>
                  {item.feedback.handlingNote || '（未填写处理备注）'}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
