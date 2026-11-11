import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type {
  AiDebugMessage,
  AiDebugRequestBody,
  AiDebugSseEvent,
  AiModel,
  AiPromptVersion,
  AiReasoningMode,
  AiScene,
} from '@/types/ai'
import { BusinessError, HttpRequestError } from '@/types/error'
import { toast } from 'sonner'
import { postAiDebugChat } from '@/api/ai-sse'
import {
  fetchAiModels,
  fetchAiPromptVersions,
  fetchAiPrompts,
  fetchAiSceneBindings,
  stopAiDebugChat,
} from '@/api/modules/ai'

export const MAX_MESSAGES = 30
export const MAX_MESSAGE_LENGTH = 60_000
/** 「使用场景默认模型」哨兵值：Base UI Select 的空串会退化为占位符。 */
export const DEFAULT_MODEL_VALUE = 'default'
export const CURRENT_PROMPT_VALUE = 'current'

const DEFAULT_SCENE: AiScene = 'general_chat'

export type DebugStatus = 'idle' | 'running' | 'done' | 'stopped' | 'error'

export interface DebugUsage {
  inputTokens: number | null
  outputTokens: number | null
  reasoningTokens: number | null
}

export interface DebugRunState {
  requestId: string | null
  messageId: string | null
  startedAt: number | null
  firstTokenAt: number | null
  latencyMs: number | null
  finishReason: string | null
  modelId: string | null
  usage: DebugUsage | null
  error: {
    code: string
    message: string
    requestId: string | null
    retryable: boolean
  } | null
}

export interface DebugEventLogEntry {
  id: number
  time: number
  type: AiDebugSseEvent['type']
  summary: string
}

function createRunState(): DebugRunState {
  return {
    error: null,
    finishReason: null,
    firstTokenAt: null,
    latencyMs: null,
    messageId: null,
    modelId: null,
    requestId: null,
    startedAt: null,
    usage: null,
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * AI 调试台数据层：配置（场景绑定/模型/提示词版本）+ SSE 流式对话。
 *
 * 中止策略：
 * - 新一轮请求前 abort 上一轮的 fetch；
 * - 用户点「停止」时先本地 abort，再尽力通知后端 `stopAiDebugChat`；
 * - 页面卸载时 abort，并用自增序号使迟到的回调失效，避免卸载后写状态。
 */
export function useAiDebugChat() {
  const modelsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiModels(signal),
    queryKey: ['ai-models'],
  })
  const bindingsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiSceneBindings(signal),
    queryKey: ['ai-scene-bindings'],
  })
  const promptsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiPrompts(signal),
    queryKey: ['ai-prompts'],
  })

  const [scene, setSceneState] = useState<AiScene>(DEFAULT_SCENE)
  const [modelId, setModelId] = useState<string>(DEFAULT_MODEL_VALUE)
  const [promptVersionId, setPromptVersionId] =
    useState<string>(CURRENT_PROMPT_VALUE)
  const [reasoningMode, setReasoningMode] = useState<AiReasoningMode>('OFF')

  const [messages, setMessages] = useState<AiDebugMessage[]>([])
  const [draft, setDraft] = useState('')

  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState<DebugStatus>('idle')
  const [run, setRun] = useState<DebugRunState>(createRunState)
  const [streamText, setStreamText] = useState('')
  const [eventLog, setEventLog] = useState<DebugEventLogEntry[]>([])

  const abortRef = useRef<AbortController | null>(null)
  const answerRef = useRef('')
  const sequenceRef = useRef(0)
  const logIdRef = useRef(0)
  const userStoppedRef = useRef(false)
  const requestIdRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      // 卸载即中止：递增序号让迟到的回调不再写状态
      sequenceRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const models: AiModel[] = modelsQuery.data?.items ?? []
  const bindings = bindingsQuery.data?.items ?? []
  const prompts = promptsQuery.data?.items ?? []

  const binding = bindings.find((item) => item.scene === scene) ?? null
  const promptId =
    binding?.promptTemplateId ??
    binding?.promptId ??
    prompts.find((item) => item.scene === scene)?.id ??
    null

  const versionsQuery = useQuery({
    enabled: Boolean(promptId),
    queryFn: ({ signal }) => fetchAiPromptVersions(promptId ?? '', signal),
    queryKey: ['ai-prompt-versions', promptId],
  })

  const promptVersions: AiPromptVersion[] = versionsQuery.data?.items ?? []
  const enabledModels = models.filter((model) => model.enabled)

  const configLoading = modelsQuery.isPending || bindingsQuery.isPending
  const configError =
    modelsQuery.error ?? bindingsQuery.error ?? promptsQuery.error ?? null

  const setScene = (next: AiScene) => {
    if (next === scene) {
      return
    }
    // 场景决定模型与提示词，切换时回到该场景的默认配置
    setSceneState(next)
    setModelId(DEFAULT_MODEL_VALUE)
    setPromptVersionId(CURRENT_PROMPT_VALUE)
  }

  const addMessage = (role: AiDebugMessage['role']) => {
    setMessages((prev) => {
      if (prev.length >= MAX_MESSAGES) {
        toast.error(`上下文最多 ${MAX_MESSAGES} 条`)
        return prev
      }
      return [...prev, { content: '', role }]
    })
  }

  const updateMessage = (index: number, patch: Partial<AiDebugMessage>) => {
    setMessages((prev) =>
      prev.map((item, current) =>
        current === index ? { ...item, ...patch } : item
      )
    )
  }

  const removeMessage = (index: number) => {
    setMessages((prev) => prev.filter((_, current) => current !== index))
  }

  const clearAll = () => {
    setMessages([])
    setDraft('')
    setStreamText('')
    setEventLog([])
    setRun(createRunState())
    setStatus('idle')
  }

  const pushLog = (type: AiDebugSseEvent['type'], summary: string) => {
    logIdRef.current += 1
    const entry: DebugEventLogEntry = {
      id: logIdRef.current,
      summary,
      time: Date.now(),
      type,
    }
    setEventLog((prev) => [...prev, entry])
  }

  const handleEvent = (event: AiDebugSseEvent) => {
    switch (event.type) {
      case 'message': {
        requestIdRef.current = event.data.requestId
        setRun((prev) => ({
          ...prev,
          messageId: event.data.messageId,
          requestId: event.data.requestId,
        }))
        pushLog('message', `requestId: ${event.data.requestId}`)
        break
      }
      case 'progress': {
        pushLog('progress', `${event.data.stage}：${event.data.message}`)
        break
      }
      case 'delta': {
        const now = Date.now()
        answerRef.current += event.data.text
        setStreamText(answerRef.current)
        setRun((prev) =>
          prev.firstTokenAt === null ? { ...prev, firstTokenAt: now } : prev
        )
        break
      }
      case 'done': {
        setRun((prev) => ({
          ...prev,
          finishReason: event.data.finishReason,
          latencyMs: event.data.latencyMs,
          messageId: event.data.messageId,
          modelId: event.data.model.id,
          usage: event.data.usage,
        }))
        setStatus('done')
        pushLog(
          'done',
          `finishReason: ${event.data.finishReason}，耗时 ${event.data.latencyMs} ms`
        )
        break
      }
      case 'stopped': {
        answerRef.current =
          event.data.partialContent || event.data.content || ''
        setStreamText(answerRef.current)
        setRun((prev) => ({
          ...prev,
          messageId: event.data.messageId,
          usage: event.data.usage ?? prev.usage,
        }))
        setStatus('stopped')
        pushLog('stopped', '已停止生成')
        break
      }
      case 'error': {
        setRun((prev) => ({
          ...prev,
          error: {
            code: event.data.code,
            message: event.data.message,
            requestId: event.data.requestId,
            retryable: event.data.retryable,
          },
        }))
        setStatus('error')
        pushLog('error', `${event.data.code}：${event.data.message}`)
        break
      }
    }
  }

  const canSend =
    !running &&
    enabledModels.length > 0 &&
    draft.trim().length > 0 &&
    messages.length < MAX_MESSAGES

  const send = async () => {
    if (!canSend) {
      return
    }
    const context = messages.filter((item) => item.content.trim())
    if (context.length + 1 > MAX_MESSAGES) {
      toast.error(`消息总数不能超过 ${MAX_MESSAGES} 条`)
      return
    }

    const payload: AiDebugMessage[] = [
      ...context,
      { content: draft.trim().slice(0, MAX_MESSAGE_LENGTH), role: 'user' },
    ]
    const body: AiDebugRequestBody = {
      messages: payload,
      modelId: modelId === DEFAULT_MODEL_VALUE ? undefined : modelId,
      promptVersionId:
        promptVersionId === CURRENT_PROMPT_VALUE ? undefined : promptVersionId,
      reasoningMode,
      scene,
    }

    // 重新请求前中止上一路流，避免两路 delta 混写
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const sequence = sequenceRef.current + 1
    sequenceRef.current = sequence
    userStoppedRef.current = false
    answerRef.current = ''

    setMessages(payload)
    setDraft('')
    setStreamText('')
    setEventLog([])
    setRun({ ...createRunState(), startedAt: Date.now() })
    setStatus('running')
    setRunning(true)
    requestIdRef.current = null

    try {
      await postAiDebugChat(body, {
        onEvent: (event) => {
          if (sequence === sequenceRef.current) {
            handleEvent(event)
          }
        },
        signal: controller.signal,
      })
    } catch (error) {
      if (sequence !== sequenceRef.current) {
        return
      }
      if (controller.signal.aborted) {
        setStatus(userStoppedRef.current ? 'stopped' : 'error')
        if (!userStoppedRef.current) {
          toast.error('请求已中止')
        }
        return
      }
      setStatus('error')
      setRun((prev) => ({
        ...prev,
        error: {
          code: 'REQUEST_FAILED',
          message: errorMessage(error),
          requestId: null,
          retryable: true,
        },
      }))
      toast.error(errorMessage(error))
      pushLog('error', errorMessage(error))
    } finally {
      if (sequence === sequenceRef.current) {
        abortRef.current = null
        setRunning(false)
        const answer = answerRef.current
        if (answer.trim()) {
          setMessages((prev) =>
            [...prev, { content: answer, role: 'assistant' as const }].slice(
              -MAX_MESSAGES
            )
          )
        }
        setStreamText('')
        answerRef.current = ''
      }
    }
  }

  const stop = async () => {
    if (!running) {
      return
    }
    userStoppedRef.current = true
    const requestId = requestIdRef.current
    abortRef.current?.abort()
    if (requestId) {
      try {
        await stopAiDebugChat(requestId)
      } catch (_error) {
        // 后端停止失败不影响本地已中止的流
        toast.error('本地已停止，但后端停止请求未成功')
      }
    }
  }

  return {
    addMessage,
    binding,
    canSend,
    clearAll,
    configError,
    configLoading,
    draft,
    enabledModels,
    eventLog,
    messages,
    modelId,
    promptVersionId,
    promptVersions,
    reasoningMode,
    refetchConfig: () => {
      void modelsQuery.refetch()
      void bindingsQuery.refetch()
      void promptsQuery.refetch()
    },
    removeMessage,
    run,
    running,
    scene,
    send,
    setDraft,
    setModelId,
    setPromptVersionId,
    setReasoningMode,
    setScene,
    status,
    stop,
    streamText,
    updateMessage,
  }
}
