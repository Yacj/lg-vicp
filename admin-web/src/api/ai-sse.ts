import type { AiDebugRequestBody, AiDebugSseEvent } from '@/types/ai'
import { B_ADMIN_CLIENT } from '@/types/auth'
import { HttpRequestError } from '@/types/error'
import { getHttpAccessToken, httpBaseURL } from '@/api/http/client'

const DEBUG_CHAT_URL = '/api/v1/platform/ai/debug/chat'
const KNOWN_SSE_EVENTS = new Set([
  'message',
  'progress',
  'delta',
  'done',
  'stopped',
  'error',
])
/** 终结事件：到达后流中已无有效数据，前端主动结束读取（不依赖后端关闭连接）。 */
const TERMINAL_SSE_EVENTS = new Set(['done', 'stopped', 'error'])

/** 拼接基础地址与接口路径，避免 baseURL 尾斜杠导致的双斜杠。 */
function joinApiUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

/** 单个 SSE 帧（event 行 + data 行）。 */
export interface DebugSseFrame {
  event: string
  data: string
}

/** 解析单个帧文本（event:/data: 行，无空行分隔符）。 */
export function parseDebugSseFrameText(
  frameText: string
): DebugSseFrame | null {
  let event = ''
  const dataLines: string[] = []
  for (const line of frameText.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trimStart())
    }
  }
  if (dataLines.length === 0) {
    return null
  }
  return { data: dataLines.join('\n'), event }
}

/** 将 SSE 帧转为事件；未知事件或非法 JSON 返回 null。 */
export function parseDebugSseFrame(
  frame: DebugSseFrame
): AiDebugSseEvent | null {
  if (!KNOWN_SSE_EVENTS.has(frame.event)) {
    return null
  }
  try {
    return {
      data: JSON.parse(frame.data),
      type: frame.event as AiDebugSseEvent['type'],
    }
  } catch (_error) {
    return null
  }
}

/**
 * 创建有状态的 SSE 流解析器：按 `\n\n` 切分完整帧，跨 chunk 自动缓冲残帧。
 * 返回本次 chunk 解析出的全部事件。
 */
export function createDebugSseParser(): (chunk: string) => AiDebugSseEvent[] {
  let buffer = ''
  return (chunk: string): AiDebugSseEvent[] => {
    buffer += chunk
    const events: AiDebugSseEvent[] = []
    let separatorIndex = buffer.indexOf('\n\n')
    while (separatorIndex !== -1) {
      const frameText = buffer.slice(0, separatorIndex)
      buffer = buffer.slice(separatorIndex + 2)
      const frame = parseDebugSseFrameText(frameText)
      const event = frame ? parseDebugSseFrame(frame) : null
      if (event) {
        events.push(event)
      }
      separatorIndex = buffer.indexOf('\n\n')
    }
    return events
  }
}

export interface AiDebugChatStreamOptions {
  signal?: AbortSignal
  /** 每个 SSE 事件回调（message/progress/delta/done/stopped/error）。 */
  onEvent: (event: AiDebugSseEvent) => void
}

/**
 * 发起调试对话（SSE 流式）。
 * 不经过 axios 的 JSON envelope 解包；停止生成时调用方应同时 abort signal 与
 * `stopAiDebugChat`，避免后端继续跑完推理。
 */
export async function postAiDebugChat(
  body: AiDebugRequestBody,
  options: AiDebugChatStreamOptions
): Promise<void> {
  const token = getHttpAccessToken()
  const response = await fetch(joinApiUrl(httpBaseURL, DEBUG_CHAT_URL), {
    body: JSON.stringify(body),
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      // 客户端类型与登录态无关，始终携带，避免无 token 时 preflight 被网关拦截
      'X-Client-Type': B_ADMIN_CLIENT,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    method: 'POST',
    signal: options.signal,
  })

  if (!response.ok) {
    let requestId: string | undefined
    try {
      const payload = (await response.json()) as { requestId?: string }
      requestId = payload.requestId
    } catch (_error) {
      // 非 JSON 错误体时仅保留状态码
    }
    throw new HttpRequestError(`调试请求失败（HTTP ${response.status}）`, {
      requestId,
      status: response.status,
    })
  }

  if (!response.body) {
    throw new HttpRequestError('当前浏览器不支持流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = createDebugSseParser()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      const text = decoder.decode(value, { stream: true })
      for (const event of parser(text)) {
        options.onEvent(event)
        // 终结事件后主动取消读取，避免后端 keep-alive 不关闭连接导致 promise 挂起
        if (TERMINAL_SSE_EVENTS.has(event.type)) {
          await reader.cancel().catch(() => undefined)
          return
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch (_error) {
      // cancel 后 reader 锁已释放，无需再次释放
    }
  }
}
