import { createFileRoute } from '@tanstack/react-router'
import { assertMenuRouteAccess } from '@/lib/menu-route-guard'
import { ReportSettingsPage } from '@/features/reports/settings'

/** 报告设置（后端菜单 `/reports/settings`），静态占位避免被 `/reports/$id` 捕获。 */
export const Route = createFileRoute('/_authenticated/reports/settings')({
  beforeLoad: () => assertMenuRouteAccess('/reports/settings'),
  component: ReportSettingsPage,
})
