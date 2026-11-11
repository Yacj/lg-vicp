import type {
  ClientSelectableDepartment,
  ProjectVisibility,
  StoredProjectVisibility,
  UpdateProjectVisibilityBody,
} from '@/api/types'

export type ProjectListKind = 'mine' | 'public'

/** 列表视图过滤：ALL 是视图，不是存储权限类型。 */
export type ProjectListScope = 'ALL' | 'PUBLIC' | 'PRIVATE'

export type ProjectVisibilityTone = 'private' | 'public' | 'department'

export const PROJECT_WRITE_VISIBILITIES: ProjectVisibility[] = ['PRIVATE', 'PUBLIC', 'DEPARTMENT']

/** 可写入的可见范围：私有 / 公开（全部登录用户）/ 公开（按部门）。 */
export function isWriteVisibility(value: string | undefined | null): value is ProjectVisibility {
  return value === 'PRIVATE' || value === 'PUBLIC' || value === 'DEPARTMENT'
}

/** 历史 PUBLIC 已升级为一等可写值；保留判定以兼容旧数据展示。 */
export function isLegacyPublicVisibility(value: string | undefined | null) {
  return value === 'PUBLIC'
}

export function projectVisibilityLabel(visibility: string | undefined | null) {
  if (visibility === 'DEPARTMENT') {
    return '按部门公开'
  }
  if (visibility === 'PUBLIC') {
    return '公开'
  }
  return '私有'
}

export function projectVisibilityTone(visibility: string | undefined | null): ProjectVisibilityTone {
  if (visibility === 'DEPARTMENT') {
    return 'department'
  }
  if (visibility === 'PUBLIC') {
    return 'public'
  }
  return 'private'
}

export function canSelectDepartmentVisibility(departments: Array<{ id: string }>) {
  return departments.length > 0
}

/** 一级选择：私有 / 公开。DEPARTMENT 属于「公开」的子选项。 */
export type ProjectVisibilityMode = 'PRIVATE' | 'PUBLIC'
/** 二级选择：公开给全部登录用户 / 公开给指定部门。 */
export type ProjectPublicScope = 'ALL' | 'DEPARTMENT'

export function visibilityModeOf(value: string | undefined | null): ProjectVisibilityMode {
  return value === 'PUBLIC' || value === 'DEPARTMENT' ? 'PUBLIC' : 'PRIVATE'
}

export function visibilityScopeOf(value: string | undefined | null): ProjectPublicScope {
  return value === 'DEPARTMENT' ? 'DEPARTMENT' : 'ALL'
}

/**
 * 两级选择 → 存储值。
 * 私有优先；公开下未选部门即为「公开给全部登录用户」（新建设置公开时的默认）。
 * `visibilityFromSelection('PUBLIC', 'DEPARTMENT')` 返回 DEPARTMENT，
 * 因此已处于「公开 + 部门」时再点「公开」不会把子选项重置为全部。
 */
export function visibilityFromSelection(
  mode: ProjectVisibilityMode,
  scope: ProjectPublicScope,
): ProjectVisibility {
  if (mode === 'PRIVATE') {
    return 'PRIVATE'
  }
  return scope === 'DEPARTMENT' ? 'DEPARTMENT' : 'PUBLIC'
}

export function autoSelectDepartmentId(departments: Array<{ id: string }>, currentId?: string | null) {
  if (currentId && departments.some(item => item.id === currentId)) {
    return currentId
  }
  return departments.length === 1 ? departments[0].id : ''
}

export function resolveDepartmentName(
  departmentId: string | null | undefined,
  departments: Array<Pick<ClientSelectableDepartment, 'id' | 'name'>>,
  fallbackName?: string | null,
) {
  const attached = fallbackName?.trim()
  if (attached) {
    return attached
  }
  if (!departmentId) {
    return ''
  }
  return departments.find(item => item.id === departmentId)?.name || ''
}

export function formatDepartmentVisibilityDetails(options: {
  visibility: string | undefined | null
  departmentName?: string | null
  includeChildDepartments?: boolean | null
}) {
  if (options.visibility !== 'DEPARTMENT') {
    return []
  }

  const details: string[] = []
  const departmentName = options.departmentName?.trim()
  if (departmentName) {
    details.push(departmentName)
  }
  if (options.includeChildDepartments !== false) {
    details.push('包含下级部门')
  }
  return details
}

/**
 * 构造可见性提交体。
 * - PRIVATE / PUBLIC 不携带部门字段（后端 schema 明确拒绝）。
 * - DEPARTMENT 只要求部门存在且未删除，不要求创建者属于该部门。
 */
export function buildProjectVisibilityPayload(input: {
  visibility: string | undefined | null
  visibleDepartmentId?: string | null
  includeChildDepartments?: boolean | null
  departments?: Array<{ id: string }>
}): { ok: true, data: UpdateProjectVisibilityBody } | { ok: false, error: string } {
  if (!isWriteVisibility(input.visibility)) {
    return { ok: false, error: '请选择私有或公开' }
  }

  if (input.visibility === 'PRIVATE' || input.visibility === 'PUBLIC') {
    return { ok: true, data: { visibility: input.visibility } }
  }

  if (input.departments && !canSelectDepartmentVisibility(input.departments)) {
    return { ok: false, error: '系统暂无可选部门，无法按部门公开' }
  }

  const visibleDepartmentId = input.visibleDepartmentId?.trim()
  if (!visibleDepartmentId) {
    return { ok: false, error: '按部门公开必须选择部门' }
  }

  if (input.departments && !input.departments.some(item => item.id === visibleDepartmentId)) {
    return { ok: false, error: '所选部门不存在或已删除' }
  }

  return {
    ok: true,
    data: {
      visibility: 'DEPARTMENT',
      visibleDepartmentId,
      includeChildDepartments: input.includeChildDepartments !== false,
    },
  }
}

/**
 * 列表 Tab → scope 参数。
 * ALL 是视图过滤；PUBLIC/PRIVATE 由后端在授权范围内过滤，前端不做本地假筛选。
 */
export function projectListScopeOf(filter: 'ALL' | 'PUBLIC' | 'PRIVATE'): ProjectListScope {
  return filter
}

export function projectListEmptyTitle(filter: ProjectListScope, hasKeyword: boolean) {
  if (hasKeyword) {
    return '没有找到匹配项目'
  }
  if (filter === 'PUBLIC') {
    return '暂无公开项目'
  }
  if (filter === 'PRIVATE') {
    return '暂无私有项目'
  }
  return '暂无项目'
}

/** 历史入口 scope=public 走独立公开案例页；其余落回我的项目。 */
export function resolveProjectListKind(scope?: string | null): ProjectListKind {
  return scope === 'public' ? 'public' : 'mine'
}

export function projectListApiName(kind: ProjectListKind): 'getMy' | 'getPublic' {
  return kind === 'public' ? 'getPublic' : 'getMy'
}

/** 列表行上的可见范围文案（含部门细节）。 */
export function formatProjectVisibilitySummary(options: {
  visibility: StoredProjectVisibility | undefined | null
  departmentName?: string | null
  includeChildDepartments?: boolean | null
}) {
  const label = projectVisibilityLabel(options.visibility)
  const details = formatDepartmentVisibilityDetails(options)
  return details.length > 0 ? `${label} · ${details.join(' · ')}` : label
}
