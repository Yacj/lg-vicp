import { createFileRoute } from '@tanstack/react-router'
import { PlatformReportsPage } from '@/features/reports/center'

/**
 * `/reports/list` 旧深链接：内容与菜单「报告列表」（`/reports/center`）同一页，
 * 保留是为了不打断历史链接与详情页返回；新代码请跳 `/reports/center`。
 */
export const Route = createFileRoute('/_authenticated/reports/list')({
  component: PlatformReportsPage,
})
