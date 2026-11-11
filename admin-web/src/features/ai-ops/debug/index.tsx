import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AiReasoningMode, AiScene } from '@/types/ai'
import { AlertCircle, Copy, Plus, Send, Square, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { getAiSceneLabel } from '@/lib/project'
import { cn } from '@/lib/utils'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import {
  AI_SCENE_OPTIONS,
  formatDateTime,
  formatDuration,
  formatTime,
  reasoningModeLabel,
} from '../lib/labels'
import {
  CURRENT_PROMPT_VALUE,
  DEFAULT_MODEL_VALUE,
  MAX_MESSAGES,
  MAX_MESSAGE_LENGTH,
  useAiDebugChat,
  type DebugEventLogEntry,
  type DebugStatus,
} from './use-ai-debug-chat'

const STATUS_META: Record<
  DebugStatus,
  {
    label: string
    variant: 'secondary' | 'info' | 'success' | 'warning' | 'destructive-soft'
  }
> = {
  done: { label: '已完成', variant: 'success' },
  error: { label: '失败', variant: 'destructive-soft' },
  idle: { label: '待发送', variant: 'secondary' },
  running: { label: '生成中', variant: 'info' },
  stopped: { label: '已停止', variant: 'warning' },
}

const EVENT_VARIANT: Record<
  DebugEventLogEntry['type'],
  'info' | 'warning' | 'success' | 'secondary' | 'destructive-soft'
> = {
  delta: 'success',
  done: 'secondary',
  error: 'destructive-soft',
  message: 'info',
  progress: 'warning',
  stopped: 'secondary',
}

const REASONING_OPTIONS: { label: string; value: AiReasoningMode }[] = [
  { label: '快速回答', value: 'OFF' },
  { label: '深度分析', value: 'ON' },
]

function DetailRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className='flex items-start justify-between gap-3 border-b border-split py-1.5 last:border-b-0'>
      <span className='shrink-0 text-xs leading-5 text-muted-foreground'>
        {label}
      </span>
      <span className='min-w-0 text-end text-xs leading-5 break-words text-foreground'>
        {children}
      </span>
    </div>
  )
}

/** AI 调试台：配置请求 → 编辑上下文 → SSE 流式回答 → 请求详情。 */
export default function AiOpsDebugPage() {
  const { can } = usePermissions()

  if (!can(['system:ai:debug:use'])) {
    return (
      <Page>
        <PageHeader
          title='AI 调试台'
        />
        <PageCard className='flex flex-col items-center justify-center gap-2 px-4 py-16 text-center'>
          <p className='text-sm leading-5 text-foreground'>暂无调试权限</p>
          <p className='text-xs leading-5 text-muted-foreground'>
            需要 system:ai:debug:use 权限，请联系管理员分配。
          </p>
        </PageCard>
      </Page>
    )
  }

  return <DebugWorkspace />
}

function DebugWorkspace() {
  const debug = useAiDebugChat()
  const [panelOpen, setPanelOpen] = useState(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = bodyRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [debug.streamText, debug.messages.length])

  const statusMeta = STATUS_META[debug.status]
  const firstTokenDelay =
    debug.run.firstTokenAt !== null && debug.run.startedAt !== null
      ? debug.run.firstTokenAt - debug.run.startedAt
      : null

  const lastAnswer = (() => {
    for (let index = debug.messages.length - 1; index >= 0; index -= 1) {
      const message = debug.messages[index]
      if (message.role === 'assistant' && message.content.trim()) {
        return message.content
      }
    }
    return debug.streamText
  })()

  const copyResult = async () => {
    if (!lastAnswer) {
      toast.error('暂无可复制的内容')
      return
    }
    try {
      await navigator.clipboard.writeText(lastAnswer)
      toast.success('已复制回答')
    } catch (_error) {
      toast.error('复制失败，请手动选择文本')
    }
  }

  const modelOptions = [
    {
      label: debug.binding?.defaultModelName
        ? `场景默认（${debug.binding.defaultModelName}）`
        : '场景默认模型',
      value: DEFAULT_MODEL_VALUE,
    },
    ...debug.enabledModels.map((model) => ({
      label: `${model.displayName}（${model.modelId}）`,
      value: model.id,
    })),
  ]

  const promptOptions = [
    { label: '使用当前发布版本', value: CURRENT_PROMPT_VALUE },
    ...debug.promptVersions.map((version) => ({
      label: `v${version.version}（${version.status}）`,
      value: version.id,
    })),
  ]

  const canClear = debug.messages.length > 0 || Boolean(debug.streamText)

  return (
    <Page>
      <PageHeader
        title='AI 调试台'
      />

      <div className='grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)_300px]'>
        {/* 左栏：请求配置与上下文 */}
        <div className='flex min-w-0 flex-col gap-4'>
          <PageCard className='flex flex-col gap-3 p-4'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              请求配置
            </h2>

            {debug.configLoading ? (
              <div className='grid gap-2'>
                {Array.from({ length: 4 }).map((_, index) => (
                  <Skeleton key={index} className='h-8 w-full' />
                ))}
              </div>
            ) : debug.configError ? (
              <div className='flex flex-col items-start gap-2 rounded-md border border-destructive-border bg-destructive-bg px-3 py-2'>
                <div className='flex items-center gap-2 text-xs leading-5 text-destructive'>
                  <AlertCircle className='size-4' />
                  配置加载失败，请重试
                </div>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={debug.refetchConfig}
                >
                  重新加载
                </Button>
              </div>
            ) : (
              <div className='grid gap-2'>
                <span className='text-xs leading-5 text-muted-foreground'>
                  场景
                </span>
                <Select
                  items={AI_SCENE_OPTIONS}
                  value={debug.scene}
                  onValueChange={(value) => {
                    if (value) {
                      debug.setScene(value as AiScene)
                    }
                  }}
                >
                  <SelectTrigger className='w-40' disabled={debug.running}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AI_SCENE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <span className='text-xs leading-5 text-muted-foreground'>
                  模型
                </span>
                <Select
                  items={modelOptions}
                  value={debug.modelId}
                  onValueChange={(value) => {
                    if (value) {
                      debug.setModelId(value)
                    }
                  }}
                >
                  <SelectTrigger className='w-40' disabled={debug.running}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {modelOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <span className='text-xs leading-5 text-muted-foreground'>
                  提示词版本
                </span>
                <Select
                  items={promptOptions}
                  value={debug.promptVersionId}
                  onValueChange={(value) => {
                    if (value) {
                      debug.setPromptVersionId(value)
                    }
                  }}
                >
                  <SelectTrigger className='w-40' disabled={debug.running}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {promptOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <span className='text-xs leading-5 text-muted-foreground'>
                  回答模式
                </span>
                <Select
                  items={REASONING_OPTIONS}
                  value={debug.reasoningMode}
                  onValueChange={(value) => {
                    if (value) {
                      debug.setReasoningMode(value as AiReasoningMode)
                    }
                  }}
                >
                  <SelectTrigger className='w-40' disabled={debug.running}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REASONING_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {debug.enabledModels.length === 0 ? (
                  <p className='text-xs leading-5 text-warning'>
                    当前没有启用的模型，无法发起调试请求。
                  </p>
                ) : null}
              </div>
            )}
          </PageCard>

          <PageCard className='flex min-h-0 flex-col gap-2 p-4'>
            <div className='flex items-center justify-between gap-2'>
              <h2 className='text-sm leading-5 font-semibold text-foreground'>
                上下文（{debug.messages.length}/{MAX_MESSAGES}）
              </h2>
              <Button
                size='sm'
                variant='outline'
                disabled={
                  debug.running || debug.messages.length >= MAX_MESSAGES
                }
                onClick={() => debug.addMessage('user')}
              >
                <Plus />
                添加
              </Button>
            </div>

            {debug.messages.length === 0 ? (
              <p className='text-xs leading-5 text-muted-foreground'>
                暂无上下文消息。发送时输入框内容会作为最后一条用户消息。
              </p>
            ) : (
              <ul className='flex max-h-80 flex-col gap-2 overflow-y-auto pe-1'>
                {debug.messages.map((message, index) => (
                  <li
                    key={`${index}-${message.role}`}
                    className='flex flex-col gap-1.5 rounded-md border border-input p-2'
                  >
                    <div className='flex items-center gap-2'>
                      <Select
                        items={[
                          { label: '用户', value: 'user' },
                          { label: '助手', value: 'assistant' },
                        ]}
                        value={message.role}
                        onValueChange={(value) => {
                          if (value === 'user' || value === 'assistant') {
                            debug.updateMessage(index, { role: value })
                          }
                        }}
                      >
                        <SelectTrigger
                          className='w-24'
                          disabled={debug.running}
                          size='sm'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value='user'>用户</SelectItem>
                          <SelectItem value='assistant'>助手</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        className='ms-auto'
                        size='icon'
                        variant='ghost'
                        aria-label={`删除第 ${index + 1} 条上下文`}
                        disabled={debug.running}
                        onClick={() => debug.removeMessage(index)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    <Textarea
                      className='min-h-16'
                      maxLength={MAX_MESSAGE_LENGTH}
                      placeholder='输入该条消息内容'
                      rows={2}
                      disabled={debug.running}
                      value={message.content}
                      onChange={(event) =>
                        debug.updateMessage(index, {
                          content: event.target.value,
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </PageCard>
        </div>

        {/* 中栏：对话与流式输出 */}
        <PageCard className='flex max-h-(--table-max-height) min-h-80 min-w-0 flex-col overflow-hidden p-0'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-sm leading-5 font-semibold text-foreground'>
                {getAiSceneLabel(debug.scene)}
              </span>
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                size='sm'
                variant='ghost'
                disabled={!lastAnswer}
                onClick={() => void copyResult()}
              >
                <Copy />
                复制结果
              </Button>
              <Button
                size='sm'
                variant='ghost'
                disabled={debug.running || !canClear}
                onClick={debug.clearAll}
              >
                清空
              </Button>
              <Button
                className='xl:hidden'
                size='sm'
                variant='outline'
                onClick={() => setPanelOpen((prev) => !prev)}
              >
                {panelOpen ? '收起详情' : '请求详情'}
              </Button>
            </div>
          </div>

          <div
            ref={bodyRef}
            className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4'
          >
            {debug.messages.length === 0 &&
            !debug.streamText &&
            !debug.running ? (
              <div className='flex flex-1 flex-col items-center justify-center gap-2 text-center'>
                <p className='text-sm leading-5 text-foreground'>AI 调试台</p>
                <p className='text-xs leading-5 text-muted-foreground'>
                  配置请求参数后输入问题，回车发送，Shift + Enter 换行
                </p>
              </div>
            ) : (
              debug.messages.map((message, index) => (
                <div
                  key={`${index}-${message.role}`}
                  className={cn(
                    'flex',
                    message.role === 'user' ? 'justify-end' : 'justify-start'
                  )}
                >
                  <div
                    className={cn(
                      'max-w-[86%] rounded-lg border px-3 py-2 text-sm leading-6 break-words whitespace-pre-wrap',
                      message.role === 'user'
                        ? 'border-primary/20 bg-primary/5 text-foreground'
                        : 'border-input bg-card text-foreground'
                    )}
                  >
                    {message.content || (
                      <span className='text-muted-foreground'>（空消息）</span>
                    )}
                  </div>
                </div>
              ))
            )}

            {debug.running || debug.streamText ? (
              <div className='flex justify-start'>
                <div className='max-w-[86%] rounded-lg border border-input bg-card px-3 py-2 text-sm leading-6 break-words whitespace-pre-wrap text-foreground'>
                  {debug.streamText || (
                    <span className='text-muted-foreground'>
                      正在等待模型响应…
                    </span>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className='flex flex-col gap-2 border-t border-split px-4 py-3'>
            <Textarea
              className='min-h-20'
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder='输入测试问题，Enter 发送，Shift + Enter 换行'
              rows={2}
              disabled={debug.running}
              value={debug.draft}
              onChange={(event) => debug.setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void debug.send()
                }
              }}
            />
            <div className='flex items-center justify-end gap-2'>
              {debug.running ? (
                <Button variant='destructive' onClick={() => void debug.stop()}>
                  <Square />
                  停止生成
                </Button>
              ) : (
                <Button
                  disabled={!debug.canSend}
                  onClick={() => void debug.send()}
                >
                  <Send />
                  发送
                </Button>
              )}
            </div>
          </div>
        </PageCard>

        {/* 右栏：请求详情（窄屏折叠到对话下方） */}
        <div
          className={cn(
            'min-w-0 flex-col gap-4 xl:flex',
            panelOpen ? 'flex' : 'hidden'
          )}
        >
          <PageCard className='flex flex-col gap-2 p-4'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              请求详情
            </h2>

            <div className='flex flex-col'>
              <DetailRow label='requestId'>
                <span className='font-mono break-all'>
                  {debug.run.requestId ?? '—'}
                </span>
              </DetailRow>
              <DetailRow label='实际模型'>{debug.run.modelId ?? '—'}</DetailRow>
              <DetailRow label='场景'>{getAiSceneLabel(debug.scene)}</DetailRow>
              <DetailRow label='提示词版本'>
                {debug.promptVersionId === CURRENT_PROMPT_VALUE
                  ? '当前发布版本'
                  : `v${debug.promptVersionId.slice(0, 8)}`}
              </DetailRow>
              <DetailRow label='回答模式'>
                {reasoningModeLabel(debug.reasoningMode)}
              </DetailRow>
              <DetailRow label='开始时间'>
                {debug.run.startedAt
                  ? formatDateTime(new Date(debug.run.startedAt).toISOString())
                  : '—'}
              </DetailRow>
              <DetailRow label='首字延迟'>
                {firstTokenDelay === null
                  ? '—'
                  : formatDuration(firstTokenDelay)}
              </DetailRow>
              <DetailRow label='总耗时'>
                {formatDuration(debug.run.latencyMs)}
              </DetailRow>
              <DetailRow label='finishReason'>
                {debug.run.finishReason ?? '—'}
              </DetailRow>
              <DetailRow label='输入 Token'>
                {debug.run.usage?.inputTokens ?? '—'}
              </DetailRow>
              <DetailRow label='输出 Token'>
                {debug.run.usage?.outputTokens ?? '—'}
              </DetailRow>
              <DetailRow label='推理 Token'>
                {debug.run.usage?.reasoningTokens ?? '—'}
              </DetailRow>
            </div>

            {debug.run.error ? (
              <div className='flex flex-col gap-1 rounded-md border border-destructive-border bg-destructive-bg px-3 py-2'>
                <span className='text-xs leading-5 font-medium text-destructive'>
                  {debug.run.error.code}
                </span>
                <span className='text-xs leading-5 break-words text-destructive'>
                  {debug.run.error.message}
                </span>
                <span className='font-mono text-xs leading-5 break-all text-muted-foreground'>
                  requestId {debug.run.error.requestId ?? '—'}
                </span>
              </div>
            ) : null}
          </PageCard>

          <PageCard className='flex min-h-0 flex-col gap-2 p-4'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              SSE 事件日志
            </h2>
            {debug.eventLog.length === 0 ? (
              <p className='text-xs leading-5 text-muted-foreground'>
                发送请求后展示事件时间线。
              </p>
            ) : (
              <ul className='flex max-h-80 flex-col gap-1.5 overflow-y-auto'>
                {debug.eventLog.map((entry) => (
                  <li
                    key={entry.id}
                    className='flex items-start gap-2 text-xs leading-5'
                  >
                    <span className='shrink-0 font-mono text-muted-foreground'>
                      {formatTime(new Date(entry.time).toISOString())}
                    </span>
                    <Badge
                      className='shrink-0'
                      variant={EVENT_VARIANT[entry.type]}
                    >
                      {entry.type}
                    </Badge>
                    <span className='min-w-0 break-words text-muted-foreground'>
                      {entry.summary}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </PageCard>
        </div>
      </div>
    </Page>
  )
}
