/**
 * 项目中心契约。字段对齐旧 B 端 `types/project.ts` 与后端 projects 表。
 *
 * B 端只查看与删除项目：创建/编辑走 C 端工作台，平台接口只读。
 */
import type { PageResult } from './api'

export type ProjectVisibility = 'PRIVATE' | 'PUBLIC' | 'DEPARTMENT'
export type ProjectStatus = 'active' | 'deleted'

export interface ProjectItem {
  id: string
  name: string
  description: string | null
  region: string | null
  buildingType: string | null
  visibility: ProjectVisibility
  visibilityPolicy: string
  status: ProjectStatus
  metadata: Record<string, unknown> | null
  /** 后端按当前操作者投影的权限，缺失时前端按创建者/超管回退 */
  canManage?: boolean
  canEdit?: boolean
  canDelete?: boolean
  visibleDepartmentId?: string | null
  includeChildDepartments?: boolean
  createdByName?: string | null
  ownerDepartmentId?: string | null
  ownerDepartmentName?: string | null
  createdById: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ProjectPageQuery {
  page?: number
  pageSize?: number
  visibility?: ProjectVisibility
  keyword?: string
}

export type ProjectPageResult = PageResult<ProjectItem>

export interface ProjectStatistics {
  total: number
  public: number
  private: number
  department?: number
}

export interface ProjectDetailResult {
  message?: string
  project: ProjectItem
}

/** GET /ai/conversations?projectId= 单项 */
export interface ProjectConversation {
  id: string
  userId: string
  projectId: string | null
  clientApp: string
  scene: string
  title: string | null
  reasoningMode: 'OFF' | 'ON'
  isPinned: boolean
  status: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
  project: { id: string; name: string } | null
  messageCount: number
}

/** audit_logs 表投影 */
export interface ProjectAuditLog {
  id: string
  action: string
  actorUserId: string | null
  targetType: string | null
  targetId: string | null
  ip: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
}

export type ProjectAuditLogPageResult = PageResult<ProjectAuditLog>

export type ProjectAiMemoryType =
  | 'FACT'
  | 'CONSTRAINT'
  | 'DECISION'
  | 'PREFERENCE'
  | 'ASSUMPTION'
  | 'TODO'

export type ProjectAiMemoryStatus = 'ACTIVE' | 'PENDING' | 'REJECTED' | 'SUPERSEDED'
export type ProjectAiMemoryView = 'active' | 'pending' | 'history'

export interface ProjectAiMemory {
  id: string
  projectId: string
  memoryType: ProjectAiMemoryType
  title: string | null
  content: string
  status: ProjectAiMemoryStatus
  confidence: number
  verified: boolean
  sourceConversationId: string | null
  createdBy: 'USER' | 'AI'
  createdById: string | null
  createdAt: string
  updatedAt: string
}

export interface ProjectAiMemoryListResult {
  items: ProjectAiMemory[]
  view: ProjectAiMemoryView
}

export interface ProjectAiMemoryMutationResult {
  message: string
  memory?: ProjectAiMemory
}

/** 项目下我的 AI 会话分页（`GET /api/v1/ai/conversations?projectId=`）。 */
export type ProjectConversationPageResult = PageResult<ProjectConversation>
