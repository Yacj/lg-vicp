/**
 * 统一请求层。移植自旧 B 端 `src/api/http/client.ts`，保留四个关键行为：
 *
 * 1. 始终携带 `X-Client-Type: B_ADMIN`（无 token 时也要带，否则网关 preflight 会拦）；
 * 2. 401 单飞刷新：并发请求共用同一个 refreshPromise，刷新后各自重放一次；
 * 3. 刷新失败或重放仍 401 → 会话过期回调，交给上层清场跳登录；
 * 4. 403 → 同步权限并重放一次，避免角色刚变更时页面整片报错。
 *
 * 业务层只通过 `request` / `api` 调用，不要直接 new axios。
 */
import axios, {
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { isApiResponse, type ApiResponse } from '@/types/api'
import {
  B_ADMIN_CLIENT,
  type RefreshTokenResult,
  type StoredAuthSession,
} from '@/types/auth'
import { BusinessError, HttpRequestError } from '@/types/error'
import { getApiBaseUrl } from '@/lib/env'

declare module 'axios' {
  interface AxiosRequestConfig {
    retryAfterRefresh?: boolean
    retryAfterPermissionSync?: boolean
    skipPermissionSync?: boolean
    skipAuth?: boolean
    skipAuthRefresh?: boolean
  }
}

const HTTP_ERROR_MESSAGES: Record<number, string> = {
  400: '请求参数错误',
  401: '登录状态无效或已过期',
  403: '无权访问该资源',
  404: '请求资源不存在',
  408: '请求超时',
  500: '服务器内部错误',
  502: '网关错误',
  503: '服务暂不可用',
  504: '网关超时',
}

const baseURL = getApiBaseUrl()

/** SSE 等非 axios 流式请求复用的基础地址 */
export const httpBaseURL = baseURL

export const httpClient = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 60_000,
})

export function unwrapApiResponse<T>(response: ApiResponse<T>): T {
  if (response.success) {
    return response.data
  }
  throw new BusinessError(response.error, response.requestId)
}

function getRequestId(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('requestId' in value)) {
    return undefined
  }
  return typeof value.requestId === 'string' ? value.requestId : undefined
}

function normalizeHttpError(error: unknown): Error {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error : new Error('未知请求错误')
  }

  const status = error.response?.status
  const requestId = getRequestId(error.response?.data)
  return new HttpRequestError(
    status
      ? HTTP_ERROR_MESSAGES[status] || `HTTP 错误: ${status}`
      : error.message || '网络请求失败',
    { requestId, status }
  )
}

export interface HttpSessionBridge {
  getAccessToken: () => string
  getRefreshToken: () => string
  onSessionExpired: () => Promise<void> | void
  onPermissionDenied?: () => Promise<void> | void
  replaceSession: (session: StoredAuthSession) => void
}

let sessionBridge: HttpSessionBridge = {
  getAccessToken: () => '',
  getRefreshToken: () => '',
  onSessionExpired: () => undefined,
  onPermissionDenied: () => undefined,
  replaceSession: () => undefined,
}
let refreshPromise: Promise<string> | null = null
let permissionSyncPromise: Promise<void> | null = null

export function configureHttpSession(bridge: HttpSessionBridge): void {
  sessionBridge = bridge
}

/** 当前访问令牌（SSE 等非 axios 请求复用同一会话） */
export function getHttpAccessToken(): string {
  return sessionBridge.getAccessToken()
}

async function refreshSession(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const refreshToken = sessionBridge.getRefreshToken()
      if (!refreshToken) {
        throw new HttpRequestError('刷新令牌不存在，请重新登录', {
          status: 401,
        })
      }

      const response = await httpClient.request<
        ApiResponse<RefreshTokenResult>
      >({
        data: { refreshToken },
        method: 'POST',
        skipAuth: true,
        skipAuthRefresh: true,
        url: '/api/v1/auth/refresh',
      })
      if (!isApiResponse(response.data)) {
        throw new HttpRequestError('刷新令牌响应结构不符合统一契约')
      }

      const nextSession = unwrapApiResponse(
        response.data as ApiResponse<RefreshTokenResult>
      )
      if (nextSession.clientType !== B_ADMIN_CLIENT) {
        throw new HttpRequestError('当前会话不再具备 B 端访问资格', {
          status: 403,
        })
      }

      sessionBridge.replaceSession({
        accessToken: nextSession.accessToken,
        clientType: B_ADMIN_CLIENT,
        refreshToken: nextSession.refreshToken,
        refreshTokenExpiresAt: nextSession.refreshTokenExpiresAt,
      })
      return nextSession.accessToken
    })()
      .catch(async (error: unknown) => {
        await sessionBridge.onSessionExpired()
        throw error
      })
      .finally(() => {
        refreshPromise = null
      })
  }

  return refreshPromise
}

async function replayAfterRefresh<T>(
  config: InternalAxiosRequestConfig,
  rejection: unknown
): Promise<AxiosResponse<T>> {
  if (config.skipAuthRefresh) {
    return Promise.reject(rejection)
  }
  if (config.retryAfterRefresh) {
    await sessionBridge.onSessionExpired()
    return Promise.reject(rejection)
  }

  const accessToken = await refreshSession()
  config.retryAfterRefresh = true
  config.headers.set('Authorization', `Bearer ${accessToken}`)
  return httpClient.request<T>(config)
}

async function replayAfterPermissionSync<T>(
  config: InternalAxiosRequestConfig,
  rejection: unknown
): Promise<AxiosResponse<T>> {
  if (
    config.skipAuth ||
    config.skipAuthRefresh ||
    config.skipPermissionSync ||
    config.retryAfterPermissionSync
  ) {
    return Promise.reject(rejection)
  }
  if (!permissionSyncPromise) {
    permissionSyncPromise = Promise.resolve(
      sessionBridge.onPermissionDenied?.()
    ).finally(() => {
      permissionSyncPromise = null
    })
  }
  await permissionSyncPromise
  config.retryAfterPermissionSync = true
  return httpClient.request<T>(config)
}

httpClient.interceptors.request.use((config) => {
  if (!config.skipAuth) {
    // 客户端类型与登录态无关，必须始终携带
    config.headers.set('X-Client-Type', B_ADMIN_CLIENT)
    const accessToken = sessionBridge.getAccessToken()
    if (accessToken) {
      config.headers.set('Authorization', `Bearer ${accessToken}`)
    }
  }
  return config
})

httpClient.interceptors.response.use(
  (response) => {
    if (
      isApiResponse(response.data) &&
      !response.data.success &&
      (response.data.error.code === 401 || response.data.error.code === 403)
    ) {
      const rejection = new BusinessError(
        response.data.error,
        response.data.requestId
      )
      return response.data.error.code === 401
        ? replayAfterRefresh(response.config, rejection)
        : replayAfterPermissionSync(response.config, rejection)
    }
    return response
  },
  (error: unknown) => {
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      error.config
    ) {
      return replayAfterRefresh(error.config, error)
    }
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 403 &&
      error.config
    ) {
      return replayAfterPermissionSync(error.config, error)
    }
    return Promise.reject(error)
  }
)

export async function request<T>(config: AxiosRequestConfig): Promise<T> {
  try {
    if (
      config.responseType === 'blob' ||
      config.responseType === 'arraybuffer'
    ) {
      const response = await httpClient.request<T>(config)
      return response.data
    }

    const response = await httpClient.request<ApiResponse<T>>(config)
    if (!isApiResponse(response.data)) {
      throw new HttpRequestError('服务端响应结构不符合统一契约')
    }
    return unwrapApiResponse(response.data as ApiResponse<T>)
  } catch (error) {
    if (error instanceof BusinessError || error instanceof HttpRequestError) {
      throw error
    }
    throw normalizeHttpError(error)
  }
}

export const api = {
  delete: <T>(url: string, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'DELETE', url }),
  get: <T>(url: string, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'GET', url }),
  patch: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, data, method: 'PATCH', url }),
  post: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, data, method: 'POST', url }),
  put: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, data, method: 'PUT', url }),
}
