import type { WorkbenchInsights, WorkbenchOverview } from '@/types/workbench'
import { api } from '@/api/http/client'

const PLATFORM_PREFIX = '/api/v1/platform/workbench'

/** 工作台首屏聚合：指标 + 待办计数 + 最近动态，一个请求拿全 */
export function fetchWorkbenchOverview(
  signal?: AbortSignal
): Promise<WorkbenchOverview> {
  return api.get<WorkbenchOverview>(`${PLATFORM_PREFIX}/overview`, { signal })
}

/** 工作台洞察：AI 使用趋势 / 检索热度 / 热工分布，三块共用一次请求 */
export function fetchWorkbenchInsights(
  days: 7 | 30,
  signal?: AbortSignal
): Promise<WorkbenchInsights> {
  return api.get<WorkbenchInsights>(`${PLATFORM_PREFIX}/insights`, {
    params: { days },
    signal,
  })
}
