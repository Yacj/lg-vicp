import { createFileRoute } from '@tanstack/react-router'
import { KnowledgeSearchLogsPage } from '@/features/knowledge/search-logs'

/**
 * 检索日志：种子未收录该菜单（「质量与调试」下只有四个叶子），做前端隐藏路由。
 */
export const Route = createFileRoute('/_authenticated/knowledge/search-logs')({
  component: KnowledgeSearchLogsPage,
})
