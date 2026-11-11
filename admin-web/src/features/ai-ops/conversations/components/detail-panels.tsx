import type {
  AiAuditLog,
  AiMessageFeedback,
  AiReport,
  AiRetrievalLog,
  AiToolCall,
} from '@/types/ai'
import { Inbox } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableState } from '@/components/data-table/data-table-state'
import {
  feedbackReactionLabel,
  formatDateTime,
  formatDuration,
  reportStatusLabel,
} from '../../lib/labels'

/** 卡片列表的空态：与表格空态视觉一致，但用于非表格区块。 */
export function EmptyHint({ text }: { text: string }) {
  return (
    <div className='flex flex-col items-center justify-center gap-2 px-4 py-12 text-center'>
      <Inbox className='size-8 text-fg-tertiary' />
      <p className='text-sm leading-5 text-foreground'>{text}</p>
    </div>
  )
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) {
    return null
  }
  return (
    <details className='rounded-md border border-split bg-fill/40 px-2 py-1.5'>
      <summary className='cursor-pointer text-xs leading-5 text-muted-foreground'>
        {label}
      </summary>
      <pre className='mt-1 max-h-64 overflow-auto text-xs leading-5 break-all whitespace-pre-wrap text-foreground'>
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  )
}

export function RetrievalPanel({ items }: { items: AiRetrievalLog[] }) {
  return (
    <Table
      fixed
      className='min-w-3xl'
      containerClassName='max-h-(--table-max-height) overflow-y-auto'
    >
      <TableHeader>
        <TableRow>
          <TableHead>来源</TableHead>
          <TableHead className='w-20'>页码</TableHead>
          <TableHead className='w-24'>相似度</TableHead>
          <TableHead className='w-40'>关联消息</TableHead>
          <TableHead className='w-40'>检索时间</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.length === 0 ? (
          <DataTableState
            variant='empty'
            colSpan={5}
            title='暂无检索命中'
            description='该会话未触发知识库检索，或检索无命中'
          />
        ) : (
          items.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <span className='line-clamp-1 text-sm text-foreground'>
                  {item.sourceTitle ?? '未知来源'}
                </span>
              </TableCell>
              <TableCell className='text-sm text-muted-foreground tabular-nums'>
                {item.sourcePage ?? '—'}
              </TableCell>
              <TableCell className='text-sm text-muted-foreground tabular-nums'>
                {item.score === null ? '—' : item.score.toFixed(2)}
              </TableCell>
              <TableCell>
                <span className='font-mono text-xs text-muted-foreground'>
                  {item.messageId ? item.messageId.slice(0, 8) : '—'}
                </span>
              </TableCell>
              <TableCell className='text-sm text-muted-foreground'>
                {formatDateTime(item.createdAt)}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

export function ToolCallPanel({ items }: { items: AiToolCall[] }) {
  if (items.length === 0) {
    return <EmptyHint text='该会话未发生工具调用' />
  }

  return (
    <ul className='flex flex-col gap-3'>
      {items.map((item) => (
        <li
          key={item.id}
          className='flex flex-col gap-2 rounded-lg border border-input bg-card p-3'
        >
          <div className='flex flex-wrap items-center gap-2'>
            <span className='font-mono text-sm text-foreground'>
              {item.toolName}
            </span>
            <Badge variant={item.success ? 'success' : 'destructive-soft'}>
              {item.success ? '成功' : '失败'}
            </Badge>
            {item.durationMs !== null && item.durationMs !== undefined ? (
              <span className='text-xs leading-5 text-muted-foreground'>
                耗时 {formatDuration(item.durationMs)}
              </span>
            ) : null}
            <span className='text-xs leading-5 text-muted-foreground'>
              {formatDateTime(item.createdAt)}
            </span>
            {item.messageId ? (
              <span className='font-mono text-xs text-muted-foreground'>
                消息 {item.messageId.slice(0, 8)}
              </span>
            ) : null}
          </div>
          {item.errorMessage ? (
            <p className='text-xs leading-5 text-destructive'>
              {item.errorMessage}
            </p>
          ) : null}
          <div className='grid gap-2'>
            <JsonBlock label='入参 JSON' value={item.inputJson} />
            <JsonBlock label='出参 JSON' value={item.outputJson} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function FeedbackPanel({ items }: { items: AiMessageFeedback[] }) {
  if (items.length === 0) {
    return <EmptyHint text='该会话暂无用户反馈' />
  }

  return (
    <ul className='flex flex-col gap-3'>
      {items.map((item) => (
        <li
          key={item.id}
          className='flex flex-col gap-2 rounded-lg border border-input bg-card p-3'
        >
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant={item.reaction === 'LIKE' ? 'success' : 'warning'}>
              {feedbackReactionLabel(item.reaction)}
            </Badge>
            <Badge variant={item.handledAt ? 'outline' : 'secondary'}>
              {item.handledAt ? '已处理' : '待处理'}
            </Badge>
            <span className='text-xs leading-5 text-muted-foreground'>
              {formatDateTime(item.createdAt)}
            </span>
            {item.reasonCode ? (
              <span className='text-xs leading-5 text-muted-foreground'>
                原因码 {item.reasonCode}
              </span>
            ) : null}
          </div>
          <p className='text-sm leading-6 break-words whitespace-pre-wrap text-foreground'>
            {item.content || '（无文本反馈）'}
          </p>
          {item.tags.length > 0 ? (
            <div className='flex flex-wrap items-center gap-1.5'>
              {item.tags.map((tag) => (
                <Badge key={tag} variant='secondary'>
                  {tag}
                </Badge>
              ))}
            </div>
          ) : null}
          <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground'>
            <span className='font-mono'>用户 {item.userId.slice(0, 8)}</span>
            {item.handledAt ? (
              <>
                <span>处理人 {item.handledById ?? '—'}</span>
                <span>处理时间 {formatDateTime(item.handledAt)}</span>
              </>
            ) : null}
          </div>
          {item.handlingNote ? (
            <p className='rounded-md bg-fill/40 px-2 py-1.5 text-xs leading-5 text-muted-foreground'>
              处理备注：{item.handlingNote}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

export function ReportPanel({ items }: { items: AiReport[] }) {
  return (
    <Table
      fixed
      className='min-w-3xl'
      containerClassName='max-h-(--table-max-height) overflow-y-auto'
    >
      {' '}
      <TableHeader>
        <TableRow>
          <TableHead>报告类型</TableHead>
          <TableHead className='w-28'>状态</TableHead>
          <TableHead>错误信息</TableHead>
          <TableHead className='w-40'>创建时间</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.length === 0 ? (
          <DataTableState
            variant='empty'
            colSpan={4}
            title='暂无关联报告'
            description='该会话未生成报告'
          />
        ) : (
          items.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <span className='font-mono text-xs text-foreground'>
                  {item.reportType}
                </span>
              </TableCell>
              <TableCell>
                <Badge
                  variant={
                    item.status === 'READY'
                      ? 'success'
                      : item.status === 'FAILED'
                        ? 'destructive-soft'
                        : 'warning'
                  }
                >
                  {reportStatusLabel(item.status)}
                </Badge>
              </TableCell>
              <TableCell>
                <span className='line-clamp-1 text-sm text-muted-foreground'>
                  {item.errorMessage ?? '—'}
                </span>
              </TableCell>
              <TableCell className='text-sm text-muted-foreground'>
                {formatDateTime(item.createdAt)}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}

export function AuditPanel({ items }: { items: AiAuditLog[] }) {
  if (items.length === 0) {
    return <EmptyHint text='该会话暂无审计记录' />
  }

  return (
    <ul className='flex flex-col gap-3'>
      {items.map((item) => (
        <li
          key={item.id}
          className='flex flex-col gap-2 rounded-lg border border-input bg-card p-3'
        >
          <div className='flex flex-wrap items-center gap-2'>
            <span className='font-mono text-sm text-foreground'>
              {item.action}
            </span>
            <span className='text-xs leading-5 text-muted-foreground'>
              {formatDateTime(item.createdAt)}
            </span>
            <span className='font-mono text-xs text-muted-foreground'>
              操作人 {item.actorUserId ? item.actorUserId.slice(0, 8) : '—'}
            </span>
            {item.ip ? (
              <span className='text-xs leading-5 text-muted-foreground'>
                IP {item.ip}
              </span>
            ) : null}
            {item.requestId ? (
              <span className='font-mono text-xs text-muted-foreground'>
                requestId {item.requestId}
              </span>
            ) : null}
          </div>
          <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground'>
            <span>
              对象 {item.targetType ?? '—'} / {item.targetId ?? '—'}
            </span>
            {item.userAgent ? (
              <span className='line-clamp-1'>UA {item.userAgent}</span>
            ) : null}
          </div>
          <div className='grid gap-2'>
            <JsonBlock label='变更前' value={item.beforeJson} />
            <JsonBlock label='变更后' value={item.afterJson} />
          </div>
        </li>
      ))}
    </ul>
  )
}
