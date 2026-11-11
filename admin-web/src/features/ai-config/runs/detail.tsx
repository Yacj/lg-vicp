import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { RotateCcw } from 'lucide-react'
import { fetchPlatformConversationDetail } from '@/api/modules/ai'
import type {
  AiMessage,
  AiMessageRole,
  AiMessageStatus,
  AiToolCall,
} from '@/types/ai'
import {
  formatDateTime,
  formatDuration,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import {
  aiClientAppLabel,
  aiConversationStatusMeta,
  aiSceneLabel,
} from '@/features/ai-config/lib/labels'
import { useLooseNavigate } from '@/features/ai-config/lib/navigation'
import { useGoBack } from '@/hooks/use-go-back'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const MESSAGE_ROLE_LABELS: Record<AiMessageRole, string> = {
  ASSISTANT: '助手',
  SYSTEM: '系统',
  TOOL: '工具',
  USER: '用户',
}

const MESSAGE_STATUS_LABELS: Record<AiMessageStatus, string> = {
  COMPLETED: '已完成',
  FAILED: '失败',
  PENDING: '等待中',
  STOPPED: '已停止',
  STREAMING: '生成中',
}

function messageStatusTone(status: AiMessageStatus) {
  if (status === 'COMPLETED') {
    return 'success' as const
  }
  if (status === 'FAILED') {
    return 'destructive-soft' as const
  }
  if (status === 'STOPPED') {
    return 'warning' as const
  }
  return 'secondary' as const
}

function formatJson(value: unknown): string {
  if (value == null) {
    return '—'
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function toolStatusTone(tool: AiToolCall) {
  return tool.success ? ('success' as const) : ('destructive-soft' as const)
}

/**
 * 运行详情：展示会话消息、知识检索与工具调用摘要。
 * 路由 `/ai-config/runs/$id` 由路由层补齐，这里用非严格模式取参。
 */
export function AiRunDetailPage() {
  const navigate = useLooseNavigate()
  const params = useParams({ strict: false })
  const conversationId = typeof params.id === 'string' ? params.id : ''

  const goBack = useGoBack(() => {
    void navigate({ to: '/ai-config/runs' })
  })

  const detailQuery = useQuery({
    enabled: Boolean(conversationId),
    queryFn: ({ signal }) => fetchPlatformConversationDetail(conversationId, signal),
    queryKey: ['ai-platform-conversation', conversationId],
  })

  const detail = detailQuery.data
  const title = detail?.conversation.title || '运行详情'

  return (
    <Page>
      <PageHeader
        title={title}
        breadcrumbTail={detail?.conversation.title}
        back={{
          label: '返回运行记录',
          onClick: goBack,
        }}
        actions={
          <Button
            disabled={detailQuery.isFetching || !conversationId}
            variant='outline'
            onClick={() => void detailQuery.refetch()}
          >
            <RotateCcw />
            刷新
          </Button>
        }
      />

      {!conversationId ? (
        <PageCard className='px-4 py-6 text-sm text-destructive'>
          缺少会话 ID，无法加载运行详情。
        </PageCard>
      ) : detailQuery.isPending ? (
        <PageCard className='grid gap-3 p-4'>
          <Skeleton className='h-5 w-40' />
          <Skeleton className='h-24 w-full' />
          <Skeleton className='h-24 w-full' />
          <Skeleton className='h-24 w-full' />
        </PageCard>
      ) : detailQuery.isError ? (
        <PageCard className='flex flex-col items-center gap-2 px-4 py-10 text-center'>
          <p className='text-sm text-destructive'>
            {resolveErrorMessage(detailQuery.error)}
          </p>
          <Button variant='outline' onClick={() => void detailQuery.refetch()}>
            重新加载
          </Button>
        </PageCard>
      ) : detail ? (
        <>
          <PageCard className='grid gap-3 p-4'>
            <h2 className='text-sm font-semibold text-foreground'>会话信息</h2>
            <dl className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
              <InfoItem label='用户' value={detail.user.displayName} />
              <InfoItem label='项目' value={detail.project?.name ?? '未关联项目'} />
              <InfoItem label='场景' value={aiSceneLabel(detail.conversation.scene)} />
              <InfoItem
                label='客户端'
                value={aiClientAppLabel(detail.conversation.clientApp)}
              />
              <InfoItem label='创建时间' value={formatDateTime(detail.conversation.createdAt)} />
              <InfoItem label='更新时间' value={formatDateTime(detail.conversation.updatedAt)} />
              <InfoItem label='消息数' value={String(detail.messages.length)} />
              <div className='grid gap-1'>
                <dt className='text-xs text-muted-foreground'>状态</dt>
                <dd>
                  <Badge
                    dot
                    variant={aiConversationStatusMeta(detail.conversation.status).tone}
                  >
                    {aiConversationStatusMeta(detail.conversation.status).label}
                  </Badge>
                </dd>
              </div>
            </dl>
            {detail.processingSummary?.note ? (
              <p className='text-xs text-muted-foreground'>
                {detail.processingSummary.note}
              </p>
            ) : null}
            {detail.processingSummary?.stages?.length ? (
              <div className='flex flex-wrap gap-1.5'>
                {detail.processingSummary.stages.map((stage) => (
                  <Badge key={stage.stage} variant='outline'>
                    {stage.stage}：{stage.message}
                  </Badge>
                ))}
              </div>
            ) : null}
          </PageCard>

          <PageCard className='overflow-hidden p-0'>
            <div className='border-b border-split px-4 py-3'>
              <h2 className='text-sm font-semibold text-foreground'>
                消息（{detail.messages.length}）
              </h2>
            </div>
            {detail.messages.length === 0 ? (
              <p className='px-4 py-6 text-sm text-muted-foreground'>该会话暂无消息。</p>
            ) : (
              <ul className='divide-y divide-split'>
                {detail.messages.map((message) => (
                  <MessageRow key={message.id} message={message} />
                ))}
              </ul>
            )}
          </PageCard>

          <PageCard className='overflow-hidden p-0'>
            <div className='border-b border-split px-4 py-3'>
              <h2 className='text-sm font-semibold text-foreground'>
                知识检索（{detail.retrievals.length}）
              </h2>
            </div>
            <Table fixed className='min-w-3xl'>
              <TableHeader>
                <TableRow>
                  <TableHead>来源</TableHead>
                  <TableHead className='w-24'>页码</TableHead>
                  <TableHead className='w-24'>相关度</TableHead>
                  <TableHead className='w-40'>时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.retrievals.length === 0 ? (
                  <TableRow className='hover:bg-transparent'>
                    <TableCell
                      className='h-24 text-center text-sm text-muted-foreground'
                      colSpan={4}
                    >
                      本次会话没有知识检索记录。
                    </TableCell>
                  </TableRow>
                ) : (
                  detail.retrievals.map((retrieval) => (
                    <TableRow key={retrieval.id}>
                      <TableCell className='text-sm text-foreground'>
                        {retrieval.sourceTitle || '未知来源'}
                      </TableCell>
                      <TableCell className='text-sm text-muted-foreground'>
                        {retrieval.sourcePage ?? '—'}
                      </TableCell>
                      <TableCell className='text-sm text-muted-foreground tabular-nums'>
                        {retrieval.score == null ? '—' : retrieval.score.toFixed(3)}
                      </TableCell>
                      <TableCell className='text-sm text-muted-foreground'>
                        {formatDateTime(retrieval.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </PageCard>

          <PageCard className='overflow-hidden p-0'>
            <div className='border-b border-split px-4 py-3'>
              <h2 className='text-sm font-semibold text-foreground'>
                工具调用（{detail.toolCalls.length}）
              </h2>
            </div>
            {detail.toolCalls.length === 0 ? (
              <p className='px-4 py-6 text-sm text-muted-foreground'>
                本次会话没有工具调用记录。
              </p>
            ) : (
              <ul className='divide-y divide-split'>
                {detail.toolCalls.map((tool) => (
                  <li className='grid gap-2 px-4 py-3' key={tool.id}>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='font-mono text-sm text-foreground'>
                        {tool.toolName}
                      </span>
                      <Badge variant={toolStatusTone(tool)}>
                        {tool.success ? '成功' : '失败'}
                      </Badge>
                      <span className='text-xs text-muted-foreground'>
                        耗时 {formatDuration(tool.durationMs)}
                      </span>
                      <span className='text-xs text-muted-foreground'>
                        {formatDateTime(tool.createdAt)}
                      </span>
                    </div>
                    {tool.errorMessage ? (
                      <p className='text-xs break-words text-destructive'>
                        {tool.errorMessage}
                      </p>
                    ) : null}
                    <details className='rounded-md border border-split'>
                      <summary className='cursor-pointer px-3 py-2 text-xs text-muted-foreground'>
                        查看入参 / 出参
                      </summary>
                      <div className='grid gap-2 border-t border-split px-3 py-2 sm:grid-cols-2'>
                        <div className='grid gap-1'>
                          <span className='text-xs text-muted-foreground'>inputJson</span>
                          <pre className='max-h-56 overflow-auto rounded-sm bg-fill px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground'>
                            {formatJson(tool.inputJson)}
                          </pre>
                        </div>
                        <div className='grid gap-1'>
                          <span className='text-xs text-muted-foreground'>outputJson</span>
                          <pre className='max-h-56 overflow-auto rounded-sm bg-fill px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground'>
                            {formatJson(tool.outputJson)}
                          </pre>
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </PageCard>
        </>
      ) : null}
    </Page>
  )
}

function InfoItem({ label, value }: { label: string, value: string }) {
  return (
    <div className='grid gap-1'>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='truncate text-sm text-foreground' title={value}>
        {value || '—'}
      </dd>
    </div>
  )
}

function MessageRow({ message }: { message: AiMessage }) {
  return (
    <li className='grid gap-2 px-4 py-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant={message.role === 'USER' ? 'info' : 'secondary'}>
          {MESSAGE_ROLE_LABELS[message.role] ?? message.role}
        </Badge>
        <Badge variant={messageStatusTone(message.status)}>
          {MESSAGE_STATUS_LABELS[message.status] ?? message.status}
        </Badge>
        {message.model ? (
          <span className='font-mono text-xs text-muted-foreground'>
            {message.model}
          </span>
        ) : null}
        <span className='text-xs text-muted-foreground'>
          输入 {message.tokenInput ?? '—'} / 输出 {message.tokenOutput ?? '—'} tokens
        </span>
        <span className='text-xs text-muted-foreground'>
          耗时 {formatDuration(message.durationMs)}
        </span>
        <span className='text-xs text-muted-foreground'>
          {formatDateTime(message.createdAt)}
        </span>
      </div>
      <p className='text-sm leading-6 break-words whitespace-pre-wrap text-foreground'>
        {message.content || '（空消息）'}
      </p>
      {message.errorMessage ? (
        <p className='text-xs break-words text-destructive'>
          {message.errorCode ? `${message.errorCode} · ` : ''}
          {message.errorMessage}
        </p>
      ) : null}
    </li>
  )
}

export default AiRunDetailPage
