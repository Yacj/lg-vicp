import { createFileRoute } from '@tanstack/react-router'
import AiOpsConversationDetailPage from '@/features/ai-ops/conversations/detail'

/**
 * 会话运营详情：隐藏路由（种子无该菜单）。
 * 权限 `system:ai:conversation:detail` 由后端接口校验。
 */
export const Route = createFileRoute('/_authenticated/ai-ops/conversations/$id')({
  component: AiOpsConversationDetailPage,
})
