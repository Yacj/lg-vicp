import { useNavigate } from '@tanstack/react-router'

export type LooseNavigateOptions = {
  params?: Record<string, string>
  to: string
}

export type LooseNavigate = (options: LooseNavigateOptions) => Promise<void>

/**
 * `/ai-config/runs/$id`、`/ai-ops/debug` 等路由文件由路由层单独补齐；
 * 在路由树生成之前，TanStack Router 的强类型 `to` 会拒绝未注册路径。
 * 这里集中做一次宽松转型，路由落地后可直接换回强类型 `navigate` 调用。
 */
export function useLooseNavigate(): LooseNavigate {
  return useNavigate() as unknown as LooseNavigate
}

/** 运行详情路由（与路由层约定保持一致）。 */
export const AI_RUN_DETAIL_ROUTE = '/ai-config/runs/$id'
