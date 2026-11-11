import { createFileRoute } from '@tanstack/react-router'
import { KnowledgeDocumentRoute } from '@/features/knowledge/documents/document-route'

/**
 * 知识库详情：隐藏静态路由。
 * 与列表同一权限码（`system:knowledge:doc:list`），不允许「列表看不见、详情能进」。
 */
export const Route = createFileRoute('/_authenticated/knowledge/documents/$id')({
  component: KnowledgeDocumentRoute,
})
