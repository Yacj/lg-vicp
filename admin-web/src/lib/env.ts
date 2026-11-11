/**
 * 运行环境。只读取 `VITE_` 前缀的公开变量，不放行任何密钥。
 *
 * `VITE_APP_API_BASEURL` 允许两种形态：以 `/` 开头的根路径（走同源或 dev proxy），
 * 或绝对 http(s) 地址。留空表示同源，由部署层或 vite proxy 承接。
 */

const ABSOLUTE_URL = /^https?:\/\//i

export function parseApiBaseUrl(value: string | undefined): string {
  const raw = value?.trim() ?? ''
  if (!raw) {
    return ''
  }
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return raw.replace(/\/+$/, '')
  }
  if (ABSOLUTE_URL.test(raw)) {
    return raw.replace(/\/+$/, '')
  }
  throw new Error(
    'VITE_APP_API_BASEURL 必须是绝对 http(s) 地址或以 / 开头的根路径'
  )
}

let cachedBaseUrl: string | null = null

export function getApiBaseUrl(): string {
  if (cachedBaseUrl === null) {
    cachedBaseUrl = parseApiBaseUrl(import.meta.env.VITE_APP_API_BASEURL)
  }
  return cachedBaseUrl
}

export function getAppTitle(): string {
  const title = (import.meta.env.VITE_APP_TITLE ?? '').trim()
  return title || '蓝格 VICP 管理端'
}
