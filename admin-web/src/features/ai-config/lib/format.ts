import { format } from 'date-fns'
import { BusinessError, HttpRequestError } from '@/types/error'

const EMPTY_VALUE = '—'

/** 统一时间展示格式：yyyy-MM-dd HH:mm，空值或非法时间显示 —。 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return EMPTY_VALUE
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? EMPTY_VALUE : format(date, 'yyyy-MM-dd HH:mm')
}

/** 统一错误文案：业务/HTTP 错误透出后端消息，其余落到兜底提示。 */
export function resolveErrorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/** 表单里的数字输入统一按字符串维护，提交时再转数字；空串表示未填写。 */
export function toOptionalNumber(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) {
    return undefined
  }
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 毫秒耗时展示：小于 1 秒按 ms，大于等于 1 秒保留一位小数的 s。 */
export function formatDuration(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return EMPTY_VALUE
  }
  if (value < 1000) {
    return `${Math.round(value)} ms`
  }
  return `${(value / 1000).toFixed(1)} s`
}

/**
 * 客户端实测耗时计时器（服务端未返回耗时字段时使用）。
 * 放在模块内实现，避免在组件渲染作用域直接调用 Date.now 触发纯度检查。
 */
export function startTimer(): () => number {
  const startedAt = Date.now()
  return () => Date.now() - startedAt
}

/** 截断长文本，避免表格单元格撑破布局。 */
export function truncate(value: string | null | undefined, max = 120): string {
  if (!value) {
    return EMPTY_VALUE
  }
  return value.length > max ? `${value.slice(0, max)}…` : value
}

export { EMPTY_VALUE }
