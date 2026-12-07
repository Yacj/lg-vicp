/** 组织与角色：部门、角色、岗位契约（后端前缀 `/api/v1/platform`） */
import type { PageQuery, PageResult } from './api'
import type { SystemAccountRole, SystemUserStatus } from './system-user'

export interface ItemListResult<T> {
  items: T[]
}

export type SystemDataScope =
  'ALL' | 'CUSTOM' | 'DEPT' | 'DEPT_AND_CHILDREN' | 'PROJECT_OWNER' | 'SELF'

export interface SystemDepartment {
  id: string
  parentId: string | null
  code: string
  name: string
  leader: string | null
  phone: string | null
  email: string | null
  sortOrder: number
  enabled: boolean
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface SystemDepartmentTreeNode extends SystemDepartment {
  children: SystemDepartmentTreeNode[]
}

export interface SystemRole {
  id: string
  code: string
  name: string
  description: string | null
  dataScope: SystemDataScope
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export type { PageResult }

export interface SystemRoleInput {
  code: string
  name: string
  description?: string
  dataScope: SystemDataScope
  enabled: boolean
  /** 创建时可一次性带入权限 ID */
  permissionIds?: string[]
}

export type UpdateSystemRoleInput = Partial<Omit<SystemRoleInput, 'code'>>

export interface RoleMutationResult {
  message: string
  role: SystemRole
}

export interface SystemPermissionResource {
  id: string
  code: string
  name: string
  resource: string
  action: string
  description: string | null
  createdAt: string
  updatedAt: string
}

export interface RolePermissionIdsResult {
  permissionIds: string[]
}

/** 新增部门只接受基础层级字段，负责人/电话/邮箱由编辑接口维护 */
export interface CreateSystemDepartmentInput {
  parentId?: string | null
  code: string
  name: string
  sortOrder: number
  enabled: boolean
}

export interface UpdateSystemDepartmentInput {
  parentId?: string | null
  code?: string
  name?: string
  leader?: string | null
  phone?: string | null
  email?: string | null
  sortOrder?: number
  enabled?: boolean
}

export interface DepartmentMutationResult {
  message: string
  department: SystemDepartment
}

/** GET /platform/departments/:id/members 单项，与用户列表结构不同 */
export interface DepartmentMemberItem {
  userId: string
  displayName: string
  phone: string | null
  /** 后端原样下发，可能是渠道用户 */
  role: SystemAccountRole
  status: SystemUserStatus
  isPrimary: boolean
  joinedAt: string
}

export interface AddDepartmentMemberInput {
  userId: string
  isPrimary?: boolean
}

export interface DepartmentMemberMutationResult {
  message: string
  member: {
    userId: string
    departmentId: string
    isPrimary: boolean
  }
}

export interface SystemPost {
  id: string
  name: string
  code: string
  sortOrder: number
  enabled: boolean
  remark: string | null
  createdAt: string
  updatedAt: string
}

export interface SystemPostInput {
  name: string
  code: string
  sortOrder: number
  enabled: boolean
  remark?: string | null
}

/** 岗位列表后端只支持 page/pageSize，无关键词与状态参数 */
export type SystemPostPageQuery = PageQuery

export interface PostMutationResult {
  message: string
  post: SystemPost
}

export type SystemMenuType = 'DIRECTORY' | 'MENU' | 'BUTTON'

export interface SystemMenu {
  id: string
  parentId: string | null
  menuType: SystemMenuType
  name: string
  routePath: string | null
  component: string | null
  icon: string | null
  sortOrder: number
  isExternal: boolean
  visible: boolean
  enabled: boolean
  permissionCode: string | null
  createdAt: string
  updatedAt: string
}

export interface SystemMenuTreeNode extends SystemMenu {
  children: SystemMenuTreeNode[]
}

export interface SystemMenuInput {
  parentId: string | null
  menuType: SystemMenuType
  name: string
  routePath: string | null
  component: string | null
  icon: string | null
  sortOrder: number
  isExternal: boolean
  visible: boolean
  enabled: boolean
  permissionCode: string | null
}

export type UpdateSystemMenuInput = Partial<SystemMenuInput>

export interface MenuMutationResult {
  message: string
  menu: SystemMenu
}

export interface SystemDictionary {
  id: string
  code: string
  name: string
  description: string | null
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateSystemDictionaryInput {
  code: string
  name: string
  description?: string
  enabled: boolean
}

export interface UpdateSystemDictionaryInput {
  name?: string
  description?: string | null
  enabled?: boolean
}

export interface DictionaryMutationResult {
  message: string
  dictionary: SystemDictionary
}

export interface SystemDictionaryItem {
  id: string
  dictionaryId: string
  value: string
  label: string
  sortOrder: number
  enabled: boolean
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export interface SystemDictionaryItemInput {
  value: string
  label: string
  sortOrder: number
  enabled: boolean
  metadata?: Record<string, unknown>
}

export interface DictionaryItemMutationResult {
  message: string
  item: SystemDictionaryItem
}
