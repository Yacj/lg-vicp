import { useParams } from '@tanstack/react-router'
import { ProjectDetailPage } from './detail'

/** 路由适配层：项目详情是隐藏静态路由，id 从路径参数取 */
export function ProjectDetailRoute() {
  const { id } = useParams({ from: '/_authenticated/project/$id' })

  return <ProjectDetailPage projectId={id} />
}
