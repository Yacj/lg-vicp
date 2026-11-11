/**
 * 企业信息的纯展示函数：格式化附件大小、附件类型、有效期状态。
 *
 * 只做展示推断，不参与提交；有效期状态仅供人工核对，后端不据此拦截。
 */
import type { CompanyQualification } from '@/types/company'

/** 与 `Badge` 组件 variant 对齐的状态色档，避免跨模块依赖 */
type CompanyBadgeTone = 'success' | 'warning' | 'secondary' | 'destructive-soft'

export type CompanyExpiryState = 'none' | 'valid' | 'expiring' | 'expired'

const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRING_DAYS = 30

export interface CompanyExpiryMeta {
  state: CompanyExpiryState
  label: string
  tone: CompanyBadgeTone
}

export function companyAttachmentLabel(
  mimeType: string | null | undefined
): string {
  if (!mimeType) {
    return '附件'
  }
  if (mimeType === 'application/pdf') {
    return 'PDF'
  }
  if (mimeType === 'image/png') {
    return 'PNG 图片'
  }
  if (mimeType === 'image/jpeg') {
    return 'JPG 图片'
  }
  if (mimeType === 'image/svg+xml') {
    return 'SVG 图片'
  }
  return '附件'
}

export function formatCompanyFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) {
    return '—'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 今天零点，用于按自然日比较有效期 */
function startOfToday(): number {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

export function companyExpiryMeta(value: string | null): CompanyExpiryMeta {
  if (!value) {
    return { state: 'none', label: '长期有效', tone: 'secondary' }
  }
  const target = new Date(`${value}T00:00:00`)
  if (Number.isNaN(target.getTime())) {
    return { state: 'none', label: value, tone: 'secondary' }
  }
  const diffDays = Math.round((target.getTime() - startOfToday()) / DAY_MS)
  if (diffDays < 0) {
    return { state: 'expired', label: '已过期', tone: 'destructive-soft' }
  }
  if (diffDays <= EXPIRING_DAYS) {
    return { state: 'expiring', label: `${diffDays} 天后到期`, tone: 'warning' }
  }
  return { state: 'valid', label: '有效', tone: 'success' }
}

export function summarizeQualifications(
  items: readonly CompanyQualification[]
): { expiring: number; expired: number; total: number } {
  let expiring = 0
  let expired = 0
  for (const item of items) {
    const state = companyExpiryMeta(item.expireDate).state
    if (state === 'expiring') {
      expiring += 1
    }
    if (state === 'expired') {
      expired += 1
    }
  }
  return { expiring, expired, total: items.length }
}

/** 官网可能没写协议：展示时补 https://，已经是 http(s) 的原样返回 */
export function companyWebsiteHref(website: string | null): string | null {
  const value = website?.trim()
  if (!value) {
    return null
  }
  if (/^https?:\/\//i.test(value)) {
    return value
  }
  return `https://${value}`
}
