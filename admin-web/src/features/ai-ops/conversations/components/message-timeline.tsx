import { useState } from 'react'
import type { AiMessage, AiMessageFeedback, AiToolCall } from '@/types/ai'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  feedbackReactionLabel,
  formatDateTime,
  formatDuration,
  messageRoleLabel,
  messageStatusLabel,
} from '../../lib/labels'

const CLAMP_THRESHOLD = 400

/** 长文本折叠：超过阈值时默认限制 6 行，可展开全文。 */
function ClampText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const collapsible = text.length > CLAMP_THRESHOLD

  if (!text) {
    return <p className='text-sm text-muted-foreground'>（无内容）</p>
  }

  return (
    <div className='grid gap-1'>
      <p
        className={cn(
          'text-sm leading-6 break-words whitespace-pre-wrap text-foreground',
          collapsible && !expanded && 'line-clamp-6'
        )}
      >
        {text}
      </p>
      {collapsible ? (
        <Button
          className='w-fit'
          size='inline'
          variant='link'
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? '收起' : '展开全文'}
        </Button>
      ) : null}
    </div>
  )
}

function MessageMetrics({ message }: { message: AiMessage }) {
  const parts: string[] = []
  if (message.provider || message.model) {
    parts.push([message.provider, message.model].filter(Boolean).join(' / '))
  }
  if (message.tokenInput !== null || message.tokenOutput !== null) {
    parts.push(
      `Token ${message.tokenInput ?? '—'} / ${message.tokenOutput ?? '—'}`
    )
  }
  if (message.reasoningTokens !== null) {
    parts.push(`推理 Token ${message.reasoningTokens}`)
  }
  if (message.durationMs !== null) {
    parts.push(`耗时 ${formatDuration(message.durationMs)}`)
  }
  if (message.promptTemplateVersion !== null) {
    parts.push(`提示词 v${message.promptTemplateVersion}`)
  }

  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground'>
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
      {message.stopReason ? <span>停止原因 {message.stopReason}</span> : null}
      {message.requestId ? (
        <span className='font-mono'>requestId {message.requestId}</span>
      ) : null}
    </div>
  )
}

type MessageTimelineProps = {
  messages: AiMessage[]
  toolCalls: AiToolCall[]
  feedbacks: AiMessageFeedback[]
  retrievalCounts: Map<string, number>
}

/** 消息时间线：用户/助手/工具消息 + 每条消息的 token、耗时、错误码与关联线索。 */
export function MessageTimeline({
  messages,
  toolCalls,
  feedbacks,
  retrievalCounts,
}: MessageTimelineProps) {
  return (
    <ol className='flex flex-col gap-3'>
      {messages.map((message) => {
        const isUser = message.role === 'USER'
        const messageToolCalls = toolCalls.filter(
          (item) => item.messageId === message.id
        )
        const messageFeedbacks = feedbacks.filter(
          (item) => item.messageId === message.id
        )
        const retrievalCount = retrievalCounts.get(message.id) ?? 0

        return (
          <li
            key={message.id}
            className={cn('flex', isUser ? 'justify-end' : 'justify-start')}
          >
            <div
              className={cn(
                'flex w-full max-w-3xl min-w-0 flex-col gap-2 rounded-lg border p-3',
                isUser
                  ? 'border-primary/20 bg-primary/5'
                  : 'border-input bg-card'
              )}
            >
              <div className='flex flex-wrap items-center gap-2'>
                <Badge variant={isUser ? 'info' : 'secondary'}>
                  {messageRoleLabel(message.role)}
                </Badge>
                <Badge
                  variant={
                    message.status === 'FAILED'
                      ? 'destructive-soft'
                      : message.status === 'STOPPED'
                        ? 'warning'
                        : 'outline'
                  }
                >
                  {messageStatusLabel(message.status)}
                </Badge>
                <span className='text-xs leading-5 text-muted-foreground'>
                  {formatDateTime(message.createdAt)}
                </span>
                {retrievalCount > 0 ? (
                  <Badge variant='outline'>检索 {retrievalCount}</Badge>
                ) : null}
                {messageToolCalls.length > 0 ? (
                  <Badge variant='outline'>
                    工具 {messageToolCalls.length}
                  </Badge>
                ) : null}
                {messageFeedbacks.length > 0 ? (
                  <Badge variant='outline'>
                    反馈 {messageFeedbacks.length}
                  </Badge>
                ) : null}
              </div>

              <ClampText text={message.content} />

              {message.errorCode || message.errorMessage ? (
                <div className='rounded-md border border-destructive-border bg-destructive-bg px-2 py-1.5 text-xs leading-5 text-destructive'>
                  错误码 {message.errorCode ?? '—'}：
                  {message.errorMessage ?? '未返回错误信息'}
                </div>
              ) : null}

              <MessageMetrics message={message} />

              {messageFeedbacks.length > 0 ? (
                <ul className='flex flex-col gap-1 border-t border-split pt-2'>
                  {messageFeedbacks.map((feedback) => (
                    <li
                      key={feedback.id}
                      className='flex flex-wrap items-center gap-2 text-xs leading-5 text-muted-foreground'
                    >
                      <Badge
                        variant={
                          feedback.reaction === 'LIKE' ? 'success' : 'warning'
                        }
                      >
                        {feedbackReactionLabel(feedback.reaction)}
                      </Badge>
                      <span className='line-clamp-1 text-foreground'>
                        {feedback.content || '（无文本反馈）'}
                      </span>
                      {feedback.tags.length > 0 ? (
                        <span>标签 {feedback.tags.join('、')}</span>
                      ) : null}
                      {feedback.handledAt ? (
                        <span>
                          已处理 · {formatDateTime(feedback.handledAt)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
