import type { ApiErrorPayload } from './api'

/** 业务错误：HTTP 200 但 `success: false`，带后端错误码与 requestId */
export class BusinessError extends Error {
  readonly code: number
  readonly details?: unknown
  readonly requestId: string

  constructor(payload: ApiErrorPayload, requestId: string) {
    super(payload.message)
    this.name = 'BusinessError'
    this.code = payload.code
    this.details = payload.details
    this.requestId = requestId
  }
}

/** 传输层错误：超时、网关、5xx 或响应结构不符合契约 */
export class HttpRequestError extends Error {
  readonly requestId?: string
  readonly status?: number

  constructor(
    message: string,
    options: { requestId?: string; status?: number } = {}
  ) {
    super(message)
    this.name = 'HttpRequestError'
    this.requestId = options.requestId
    this.status = options.status
  }
}
