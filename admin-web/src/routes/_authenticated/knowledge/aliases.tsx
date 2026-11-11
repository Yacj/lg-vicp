import { createFileRoute } from '@tanstack/react-router'
import { KnowledgeAliasesPage } from '@/features/knowledge/aliases'

/**
 * 别名词典：种子未收录该菜单，做成前端隐藏路由，入口在「高级调试」。
 * 权限码 `system:knowledge:alias:*` 仍在后端校验，不因为隐藏路由放宽。
 */
export const Route = createFileRoute('/_authenticated/knowledge/aliases')({
  component: KnowledgeAliasesPage,
})
