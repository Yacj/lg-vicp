import { useParams } from '@tanstack/react-router'
import { KnowledgeDetailPage } from './detail'

/** 路由适配层：知识库详情是静态隐藏路由（种子只收录 `/knowledge/documents`） */
export function KnowledgeDocumentRoute() {
  const { id } = useParams({ from: '/_authenticated/knowledge/documents/$id' })

  return <KnowledgeDetailPage documentId={id} />
}
