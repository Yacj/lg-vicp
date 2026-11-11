import { createFileRoute } from '@tanstack/react-router'
import { KnowledgePublicDocumentRoute } from '@/features/knowledge/public-library/document-route'

/** 公开知识阅读：隐藏静态路由，与列表同一权限码（`system:knowledge:doc:list`） */
export const Route = createFileRoute(
  '/_authenticated/knowledge/public-library/$id'
)({
  component: KnowledgePublicDocumentRoute,
})
