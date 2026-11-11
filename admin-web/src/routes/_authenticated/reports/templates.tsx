import { createFileRoute } from '@tanstack/react-router'
import { assertMenuRouteAccess } from '@/lib/menu-route-guard'
import { ReportTemplatesPage } from '@/features/reports/templates'

/**
 * 报告模板（后端菜单 `/reports/templates`，`visible=false`）。
 * 静态占位避免被 `/reports/$id` 捕获；隐藏菜单不等于放宽权限。
 */
export const Route = createFileRoute('/_authenticated/reports/templates')({
  beforeLoad: () => assertMenuRouteAccess('/reports/templates'),
  component: ReportTemplatesPage,
})
