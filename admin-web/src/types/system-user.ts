/**
 * 用户管理契约。字段与旧 B 端 `types/system-management.ts` 对齐，
 * 后端前缀 `/api/v1/platform/users`。
 *
 * 注意业务边界：B 端只创建与维护管理后台账号（SUPER_ADMIN），
 * 普通用户与渠道用户的资料由 C 端维护，这里只读不改。
 */
import type { PageQuery } from './api'

export type SystemUserStatus = 'ACTIVE' | 'DISABLED'
export type SystemUserGender = 'MALE' | 'FEMALE' | 'UNKNOWN'
/** 可写入的账号角色（B 端只维护管理后台账号与普通用户） */
export type SystemUserRole = 'SUPER_ADMIN' | 'NORMAL_USER'
/**
 * 账号角色读模型：后端 `users.role` 还可能是 `CHANNEL_USER`（渠道用户），
 * 由 C 端或历史数据产生，B 端只读展示，不能用 SystemUserRole 收窄，否则文案会落到 undefined。
 */
export type SystemAccountRole = SystemUserRole | 'CHANNEL_USER'
export type SystemChannelType = 'DEALER' | 'SALESPERSON'
export type SystemAppCode = 'ADMIN' | 'CLIENT'

export interface SystemRecord {
  id: string
  createdAt: string
  updatedAt: string
}

/** 分端访问开关；缺省时按 `role` 回退 */
export interface UserAppAccessPublic {
  app: SystemAppCode
  enabled: boolean
}

export interface SystemDepartmentMember extends SystemRecord {
  /** 登录账号（后端取 user_identities 最早一条） */
  loginIdentifier: string | null
  phone: string | null
  email: string | null
  displayName: string
  businessIdentity?: 'GENERAL' | 'DESIGNER' | null
  companyName?: string | null
  /** 头像对象 ID（后端 files.id）；展示用 avatarUrl 由后端按需签名 */
  avatarFileId?: string | null
  avatarUrl?: string | null
  gender: SystemUserGender
  remark: string | null
  role: SystemAccountRole
  channelType: SystemChannelType | null
  /** 仅普通用户可能为 false，兼容字段；分端真源是 appAccess */
  adminLoginEnabled: boolean
  status: SystemUserStatus
  deletedAt: string | null
  lastLoginAt?: string | null
  appAccess?: UserAppAccessPublic[]
}

export interface SystemUserQuery extends PageQuery {
  keyword?: string
  departmentId?: string
  roleId?: string
  role?: SystemUserRole
  status?: SystemUserStatus
  includeDeleted?: boolean
}

export interface SystemUserRoleBrief {
  id: string
  name: string
  code: string
}

export interface SystemUserDetail {
  user: SystemDepartmentMember
  departments: Array<{ id: string; isPrimary: boolean }>
  posts: SystemUserRoleBrief[]
  roles: SystemUserRoleBrief[]
  projectCount?: number
}

export interface CreateSystemUserInput {
  identifier: string
  password: string
  displayName: string
  gender: SystemUserGender
  email?: string
  remark?: string
  role: SystemUserRole
  channelType?: SystemChannelType | null
  adminLoginEnabled?: boolean
  phone?: string
  status?: SystemUserStatus
  departmentIds?: string[]
  postIds?: string[]
  roleIds?: string[]
}

export interface UpdateSystemUserInput {
  displayName?: string
  gender?: SystemUserGender
  email?: string | null
  remark?: string | null
  phone?: string | null
  status?: SystemUserStatus
}

export interface MutationMessage {
  message: string
}

export interface UserMutationResult extends MutationMessage {
  user: SystemDepartmentMember
}

/** 导入结果：失败行由后端逐行返回，不在前端二次解析 CSV */
export interface UserImportResult extends MutationMessage {
  created: number
  failed: number
  errors: Array<{ row: number; message: string }>
}
