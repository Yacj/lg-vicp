/** 项目中心展示与权限判定（纯函数） */
import type {
  ProjectAiMemoryStatus,
  ProjectAiMemoryType,
  ProjectItem,
  ProjectStatistics,
  ProjectVisibility,
} from '@/types/project'

export type BadgeTone =
  | 'success'
  | 'warning'
  | 'info'
  | 'secondary'
  | 'destructive-soft'

export interface ProjectStatusMeta {
  label: string
  tone: BadgeTone
}

/** 后端 projects.status：active / deleted */
export function projectStatusMeta(status: ProjectItem['status']): ProjectStatusMeta {
  return status === 'active'
    ? { label: '正常', tone: 'success' }
    : { label: '已删除', tone: 'secondary' }
}

export function projectVisibilityMeta(
  visibility: ProjectVisibility
): ProjectStatusMeta {
  if (visibility === 'PUBLIC') {
    return { label: '公开', tone: 'success' }
  }
  if (visibility === 'DEPARTMENT') {
    return { label: '部门可见', tone: 'info' }
  }
  return { label: '私有', tone: 'secondary' }
}

/** 可见范围文案：私有 / 公开 / 「技术部（包含子部门）」 */
export function formatProjectVisibilityScope(
  project: Pick<
    ProjectItem,
    'visibility' | 'includeChildDepartments' | 'ownerDepartmentName'
  >
): string {
  if (project.visibility === 'PRIVATE') {
    return '私有'
  }
  if (project.visibility === 'PUBLIC') {
    return '公开'
  }
  const departmentName = project.ownerDepartmentName?.trim() || '部门'
  return project.includeChildDepartments === false
    ? departmentName
    : `${departmentName}（包含子部门）`
}

/** 管理权限：服务端 canManage 优先，回退到创建者 / 超管 */
export function isProjectManager(
  project: Pick<ProjectItem, 'createdById'> & { canManage?: boolean },
  currentUserId: string | null,
  isSuperAdmin: boolean
): boolean {
  if (typeof project.canManage === 'boolean') {
    return project.canManage
  }
  return isSuperAdmin || project.createdById === currentUserId
}

/** 删除入口：服务端 canDelete 优先，与详情页同一判定 */
export function canDeleteProjectRow(
  project: Pick<ProjectItem, 'createdById'> & {
    canManage?: boolean
    canDelete?: boolean
  },
  currentUserId: string | null,
  isSuperAdmin: boolean
): boolean {
  if (typeof project.canDelete === 'boolean') {
    return project.canDelete
  }
  return isProjectManager(project, currentUserId, isSuperAdmin)
}

export interface ProjectStatisticsDisplay {
  total: number
  public: number
  private: number
  department: number | null
}

/** 后端未返回 department 时该卡片不展示，避免补 0 造假 */
export function toStatisticsDisplay(
  stats: ProjectStatistics | undefined
): ProjectStatisticsDisplay {
  return {
    total: stats?.total ?? 0,
    public: stats?.public ?? 0,
    private: stats?.private ?? 0,
    department: typeof stats?.department === 'number' ? stats.department : null,
  }
}

export const PROJECT_VISIBILITY_OPTIONS: readonly {
  label: string
  value: 'all' | ProjectVisibility
}[] = [
  { label: '全部可见范围', value: 'all' },
  { label: '公开', value: 'PUBLIC' },
  { label: '私有', value: 'PRIVATE' },
  { label: '部门可见', value: 'DEPARTMENT' },
] as const

export function normalizeVisibilityFilter(
  value: string | null | undefined
): ProjectVisibility | undefined {
  return value === 'PUBLIC' || value === 'PRIVATE' || value === 'DEPARTMENT'
    ? value
    : undefined
}

/** AI 场景标签，对齐后端 ai_scene 枚举 */
const AI_SCENE_LABELS: Record<string, string> = {
  conversation_title: '会话标题生成',
  general_chat: '通用问答',
  information_extract: '信息抽取',
  knowledge_qa: '知识查询',
  material_compare: '材料对比',
  product_consultation: '产品咨询',
  project_design: '项目分析',
  report_generate: '报告生成',
  standard_qa: '规范查询',
  thermal_calculation: '热工计算',
  vision_understanding: '图片理解',
}

export function getAiSceneLabel(scene: string | null | undefined): string {
  if (!scene) {
    return '—'
  }
  return AI_SCENE_LABELS[scene] ?? scene
}

export const PROJECT_MEMORY_TYPE_LABELS: Record<ProjectAiMemoryType, string> = {
  ASSUMPTION: '假设',
  CONSTRAINT: '约束',
  DECISION: '决策',
  FACT: '事实',
  PREFERENCE: '偏好',
  TODO: '待办',
}

export const PROJECT_MEMORY_STATUS_LABELS: Record<
  ProjectAiMemoryStatus,
  string
> = {
  ACTIVE: '有效',
  PENDING: '待确认',
  REJECTED: '无效',
  SUPERSEDED: '已替代',
}

export function projectMemoryStatusTone(
  status: ProjectAiMemoryStatus
): BadgeTone {
  if (status === 'ACTIVE') {
    return 'success'
  }
  if (status === 'PENDING') {
    return 'warning'
  }
  if (status === 'REJECTED') {
    return 'destructive-soft'
  }
  return 'secondary'
}

export interface ProjectDetailTab {
  key: 'overview' | 'conversations' | 'reports' | 'memory' | 'audit'
  label: string
}

/** 详情 Tab：只保留有真实接口且当前账号有权限的模块 */
export function projectDetailTabs(access: {
  canViewAiMemory: boolean
  canViewAuditLogs: boolean
  canViewReports: boolean
}): ProjectDetailTab[] {
  const tabs: ProjectDetailTab[] = [
    { key: 'overview', label: '基本信息' },
    { key: 'conversations', label: 'AI 对话' },
  ]
  if (access.canViewReports) {
    tabs.push({ key: 'reports', label: '报告' })
  }
  // if (access.canViewAiMemory) {
  //   tabs.push({ key: 'memory', label: 'AI 记忆' })
  // }
  // if (access.canViewAuditLogs) {
  //   tabs.push({ key: 'audit', label: '操作记录' })
  // }
  return tabs
}
