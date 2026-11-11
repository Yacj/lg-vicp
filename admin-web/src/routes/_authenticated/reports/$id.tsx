import { createFileRoute } from '@tanstack/react-router'
import { ReportDetailPage } from '@/features/reports/detail'

/**
 * 报告详情：静态段优先于动态菜单，不与 `/reports/center`、`/reports/settings` 冲突。
 * 权限：`system:report:generate`（本人报告）或 `system:report:review`（审核），后端二次校验。
 */
export const Route = createFileRoute('/_authenticated/reports/$id')({
  component: ReportDetailPage,
})
