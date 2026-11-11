import { createFileRoute } from '@tanstack/react-router'
import { AiRunDetailPage } from '@/features/ai-config/runs/detail'

/**
 * AI 运行详情：隐藏路由（种子无 `/ai-config/runs/:id` 菜单）。
 * 与列表同一权限码 `system:ai:conversation:detail`，由后端接口校验。
 */
export const Route = createFileRoute('/_authenticated/ai-config/runs/$id')({
  component: AiRunDetailPage,
})
