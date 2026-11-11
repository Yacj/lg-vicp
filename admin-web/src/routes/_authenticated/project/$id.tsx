import { createFileRoute } from '@tanstack/react-router'
import { ProjectDetailRoute } from '@/features/projects/project-detail-route'

/**
 * 项目详情：隐藏静态路由（种子只收录 `/project` 列表）。
 * 与列表同一权限码，禁止出现「列表进不去、详情能进」。
 */
export const Route = createFileRoute('/_authenticated/project/$id')({
  component: ProjectDetailRoute,
})
