import { createFileRoute } from '@tanstack/react-router'
import { assertMenuRouteAccess } from '@/lib/menu-route-guard'
import { PlatformReportsPage } from '@/features/reports/center'

/**
 * 报告列表（后端菜单 `/reports/center`）。
 *
 * 为什么用静态路由承载：同级的 `/reports/$id` 会把 `/reports/center`、
 * `/reports/settings`、`/reports/templates` 当成报告编号，静态段必须显式占位。
 * 权限判定保持与动态页出口一致（`assertMenuRouteAccess`）。
 *
 * 该页平铺全部报告，项目只是可选筛选；从项目详情进入时带 `?projectId=` 预选。
 */
export const Route = createFileRoute('/_authenticated/reports/center')({
  beforeLoad: () => assertMenuRouteAccess('/reports/center'),
  validateSearch: (search: Record<string, unknown>): { projectId?: string } => ({
    ...(typeof search.projectId === 'string' && search.projectId
      ? { projectId: search.projectId }
      : {}),
  }),
  component: ReportsCenterRoute,
})

// eslint-disable-next-line react-refresh/only-export-components
function ReportsCenterRoute() {
  const { projectId } = Route.useSearch()
  // key 让「从项目详情带另一个 projectId 进来」时重置筛选状态，避免 effect 内 setState
  return <PlatformReportsPage key={projectId ?? 'all'} initialProjectId={projectId} />
}
