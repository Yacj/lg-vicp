import { useParams } from '@tanstack/react-router'
import { KnowledgePublicDocumentPage } from './detail'

/** 路由适配层：公开知识阅读是静态隐藏路由 */
export function KnowledgePublicDocumentRoute() {
  const { id } = useParams({
    from: '/_authenticated/knowledge/public-library/$id',
  })

  return <KnowledgePublicDocumentPage documentId={id} />
}
