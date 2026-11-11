import {
  completeFileUpload,
  createUploadIntent,
  type CompleteUploadResult,
  fetchFileStatus,
  type FileStatus,
  PresignPutError,
  putObjectWithProgress,
  type SupportedMime,
  type UploadPurpose,
} from '@/api/modules/files'
import { BusinessError, HttpRequestError } from '@/types/error'
import { sha256Of, shouldHash, type Sha256Mode } from './lib/hash'
import type { UploadPhase } from './types'

export interface UploadTaskContext {
  purpose: UploadPurpose
  projectId?: string
  signal: AbortSignal
  sha256Mode?: Sha256Mode
  maxRetries?: number
  pollStatus?: boolean
  pollIntervalMs?: number
  pollTimeoutMs?: number
  onPhase?: (phase: UploadPhase) => void
  onProgress?: (percent: number) => void
  /** 便于单测替换 */
  putObject?: typeof putObjectWithProgress
  sleep?: (ms: number) => Promise<void>
}

export interface UploadTaskOutcome {
  fileId: string
  reused: boolean
  sha256: string | null
  status?: FileStatus
  taskId?: string
}

const DEFAULT_RETRIES = 2
const DEFAULT_POLL_INTERVAL = 2000
const DEFAULT_POLL_TIMEOUT = 120_000

const COMPLETE_CONFLICT = '文件当前状态不能确认上传'

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: string }).name === 'AbortError')
  )
}

/** 只有网络类与 5xx 值得重试；业务拒绝（类型/大小/权限）重试没有意义 */
function isRetryableTransport(error: unknown): boolean {
  if (error instanceof PresignPutError) {
    return (
      error.status === undefined || error.status >= 500 || error.status === 403
    )
  }
  if (error instanceof HttpRequestError) {
    return error.status === undefined || error.status >= 500
  }
  return false
}

function abortError(): DOMException {
  return new DOMException('上传已取消', 'AbortError')
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw abortError()
  }
}

async function withRetry<T>(
  run: (attempt: number) => Promise<T>,
  maxRetries: number,
  sleep: (ms: number) => Promise<void>,
  signal: AbortSignal
): Promise<T> {
  let attempt = 0
  for (;;) {
    assertNotAborted(signal)
    try {
      return await run(attempt)
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      if (attempt >= maxRetries || !isRetryableTransport(error)) {
        throw error
      }
      attempt += 1
      await sleep(600 * 2 ** (attempt - 1))
    }
  }
}

/**
 * 四步流水线：算哈希 → 申请凭证（可秒传）→ 直传 → 确认上传 →（可选）轮询解析状态。
 * 进度区间固定：requesting 1、uploading 2-94、completing 96、processing 98、success 100。
 */
export async function runUploadTask(
  file: File,
  mime: SupportedMime,
  ctx: UploadTaskContext
): Promise<UploadTaskOutcome> {
  const {
    purpose,
    projectId,
    signal,
    sha256Mode = 'auto',
    maxRetries = DEFAULT_RETRIES,
    pollStatus = true,
    pollIntervalMs = DEFAULT_POLL_INTERVAL,
    pollTimeoutMs = DEFAULT_POLL_TIMEOUT,
    onPhase,
    onProgress,
    putObject = putObjectWithProgress,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = ctx

  let lastPercent = 0
  const emit = (percent: number) => {
    const next = Math.max(lastPercent, Math.min(100, Math.round(percent)))
    if (next === lastPercent) {
      return
    }
    lastPercent = next
    onProgress?.(next)
  }
  const phase = (next: UploadPhase) => onPhase?.(next)

  // 1. 哈希（超阈值静默跳过，只损失秒传）
  let sha256: string | null = null
  if (shouldHash(file.size, purpose, sha256Mode)) {
    phase('hashing')
    emit(1)
    sha256 = await sha256Of(file)
  }

  // 2. 申请凭证 + 3. 直传 + 4. 确认（PUT 403 / 网络错误时整段重来，凭证不可复用）
  const intentAndUpload = async () => {
    phase('requesting')
    emit(1)

    const intent = await createUploadIntent(
      {
        fileName: file.name,
        mimeType: mime,
        projectId,
        purpose,
        sha256: sha256 ?? undefined,
        sizeBytes: file.size,
      },
      signal
    )

    if (intent.mode === 'REUSE') {
      return { fileId: intent.fileId, reused: true, complete: null }
    }

    assertNotAborted(signal)
    phase('uploading')
    await putObject({
      blob: file,
      headers: intent.headers,
      onProgress: (loaded, total) => {
        if (total > 0) {
          emit(2 + (loaded / total) * 92)
        }
      },
      signal,
      url: intent.uploadUrl,
    })

    assertNotAborted(signal)
    phase('completing')
    emit(96)

    const complete = await completeWithConflictRecovery(intent.fileId, signal, sleep)
    return { fileId: complete.fileId, reused: false, complete }
  }

  const { fileId, reused, complete } = await withRetry(
    intentAndUpload,
    maxRetries,
    sleep,
    signal
  )

  if (reused) {
    phase('success')
    emit(100)
    return { fileId, reused: true, sha256 }
  }

  const result = complete as CompleteUploadResult
  let status = result.status

  // 5. 解析状态（文档类 complete 只是入队，不代表可预览）
  if (pollStatus && result.taskId) {
    phase('processing')
    emit(98)
    status = await pollUntilSettled(fileId, {
      intervalMs: pollIntervalMs,
      signal,
      sleep,
      timeoutMs: pollTimeoutMs,
    })
  }

  phase('success')
  emit(100)

  return { fileId, reused: false, sha256, status, taskId: result.taskId }
}

/**
 * complete 可能因重试而撞上「文件当前状态不能确认上传」——此时文件往往已经成功，
 * 查一次状态即可判定，避免把成功当失败。
 */
async function completeWithConflictRecovery(
  fileId: string,
  signal: AbortSignal,
  sleep: (ms: number) => Promise<void>
): Promise<CompleteUploadResult> {
  try {
    return await completeFileUpload(fileId, signal)
  } catch (error) {
    const message = error instanceof BusinessError ? error.message : ''
    if (!message.includes(COMPLETE_CONFLICT)) {
      throw error
    }
    await sleep(300)
    const { file } = await fetchFileStatus(fileId, signal)
    if (file.status === 'UPLOADING') {
      throw error
    }
    return { fileId, message: '文件已上传完成', status: file.status }
  }
}

async function pollUntilSettled(
  fileId: string,
  options: {
    intervalMs: number
    timeoutMs: number
    signal: AbortSignal
    sleep: (ms: number) => Promise<void>
  }
): Promise<FileStatus | undefined> {
  const { intervalMs, timeoutMs, signal, sleep } = options
  const deadline = Date.now() + timeoutMs
  let last: FileStatus | undefined

  while (Date.now() < deadline) {
    assertNotAborted(signal)
    try {
      const { file } = await fetchFileStatus(fileId, signal)
      last = file.status
      if (last === 'READY' || last === 'FAILED') {
        return last
      }
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      // 状态查询失败不影响上传结论，继续轮询直到超时
    }
    await sleep(intervalMs)
  }

  return last
}
