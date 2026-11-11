import { createFileRoute } from '@tanstack/react-router'
import { assertMenuRouteAccess } from '@/lib/menu-route-guard'
import { TemplateReportsPage } from '@/features/reports/template-reports'

/**
 * 模板报告（项目级生成与审核）。
 *
 * 种子菜单「报告列表」指向 `/reports/center`，该路径已改为平铺全部报告，
 * 按项目组织的模板报告因此下沉为前端隐藏路由，入口在报告列表页右上角。
 * 权限沿用 `/reports/center`（投影命中 + `system:report:generate`）。
 */
export const Route = createFileRoute('/_authenticated/reports/template-reports')({
  beforeLoad: () => assertMenuRouteAccess('/reports/center'),
  component: TemplateReportsPage,
})
