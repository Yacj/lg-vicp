/**
 * 项目中心接口。全部走后端 `/api/v1/platform/projects` 与项目维度子资源。
 *
 * 注意：B 端不创建/编辑项目，`workspace` 写接口属于 C 端，这里不封装。
 */
import type { PageResult } from '@/types/api'
import type {
  ProjectAiMemoryListResult,
  ProjectAiMemoryMutationResult,
  ProjectAiMemoryView,
  ProjectAuditLog,
  ProjectConversation,
  ProjectDetailResult,
  ProjectItem,
  ProjectPageQuery,
  ProjectPageResult,
  ProjectStatistics,
  ProjectVisibility,
} from '@/types/project'
import { api } from '@/api/http/client'

const PLATFORM_PREFIX = '/api/v1/platform'

/** 平台列表只发送后端 schema 接受的字段，空 visibility 会触发 400 */
function toListParams(query: ProjectPageQuery): Record<string, string | number> {
  const keyword = query.keyword?.trim()
  const params: Record<string, string | number> = {}
  if (query.page) {
    params.page = query.page
  }
  if (query.pageSize) {
    params.pageSize = query.pageSize
  }
  if (
    query.visibility === 'PUBLIC' ||
    query.visibility === 'PRIVATE' ||
    query.visibility === 'DEPARTMENT'
  ) {
    params.visibility = query.visibility satisfies ProjectVisibility
  }
  if (keyword) {
    params.keyword = keyword
  }
  return params
}

export function fetchPlatformProjects(
  query: ProjectPageQuery,
  signal?: AbortSignal
): Promise<ProjectPageResult> {
  return api.get<ProjectPageResult>(`${PLATFORM_PREFIX}/projects`, {
    params: toListParams(query),
    signal,
  })
}

export function fetchProjectStatistics(
  signal?: AbortSignal
): Promise<ProjectStatistics> {
  return api.get<ProjectStatistics>(
    `${PLATFORM_PREFIX}/projects/statistics`,
    { signal }
  )
}

export function fetchPlatformProject(
  projectId: string,
  signal?: AbortSignal
): Promise<ProjectDetailResult> {
  return api.get<ProjectDetailResult>(
    `${PLATFORM_PREFIX}/projects/${encodeURIComponent(projectId)}`,
    { signal }
  )
}

export function deletePlatformProject(
  projectId: string
): Promise<{ message?: string }> {
  return api.delete<{ message?: string }>(
    `${PLATFORM_PREFIX}/projects/${encodeURIComponent(projectId)}`
  )
}

export function fetchProjectConversations(
  projectId: string,
  query: { page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PageResult<ProjectConversation>> {
  return api.get<PageResult<ProjectConversation>>('/api/v1/ai/conversations', {
    params: { ...query, projectId },
    signal,
  })
}

/** 需 monitor:audit:list，前端入口按权限裁剪，后端仍会校验 */
export function fetchProjectAuditLogs(
  projectId: string,
  query: { page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PageResult<ProjectAuditLog>> {
  return api.get<PageResult<ProjectAuditLog>>(
    `${PLATFORM_PREFIX}/audit-logs`,
    { params: { ...query, projectId }, signal }
  )
}

export function fetchProjectAiMemories(
  projectId: string,
  view: ProjectAiMemoryView = 'active',
  signal?: AbortSignal
): Promise<ProjectAiMemoryListResult> {
  return api.get<ProjectAiMemoryListResult>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/ai-memories`,
    { params: { view }, signal }
  )
}

export function confirmProjectAiMemory(
  projectId: string,
  memoryId: string
): Promise<ProjectAiMemoryMutationResult> {
  return api.post<ProjectAiMemoryMutationResult>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/ai-memories/${encodeURIComponent(memoryId)}/confirm`
  )
}

export function rejectProjectAiMemory(
  projectId: string,
  memoryId: string
): Promise<ProjectAiMemoryMutationResult> {
  return api.post<ProjectAiMemoryMutationResult>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/ai-memories/${encodeURIComponent(memoryId)}/reject`
  )
}

export type { ProjectItem }
