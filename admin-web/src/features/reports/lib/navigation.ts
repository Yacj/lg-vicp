import { useNavigate } from '@tanstack/react-router'

export type ReportLooseNavigateOptions = {
  params?: Record<string, string>
  to: string
  search?: Record<string, string>
}

export type ReportLooseNavigate = (
  options: ReportLooseNavigateOptions
) => Promise<void>

/**
 * `/reports/$id`、`/reports/list` 是前端自有静态路由，路由树在构建期生成；
 * 生成之前 TanStack 的强类型 `to` 会拒绝未注册路径，这里集中做一次宽松转型。
 */
export function useReportNavigate(): ReportLooseNavigate {
  return useNavigate() as unknown as ReportLooseNavigate
}

export const REPORT_DETAIL_ROUTE = '/reports/$id'
