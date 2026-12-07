/**
 * 用户管理的展示规则与查询构造，纯函数，便于单测。
 *
 * 关键业务约束：
 * - 访问端筛选映射到后端已有的 `role` 参数，不自造 app 查询字段；
 * - 「管理后台」= SUPER_ADMIN，「客户端」= NORMAL_USER，双端用户的 role 仍是 SUPER_ADMIN；
 * - 资料编辑只允许有管理后台身份的用户，CLIENT-only 用户资料由 C 端维护。
 */
import type { FixedUserRole } from '@/types/auth'
import type {
  SystemAccountRole,
  SystemAppCode,
  SystemChannelType,
  SystemDepartmentMember,
  SystemUserGender,
  SystemUserQuery,
  SystemUserRole,
  SystemUserStatus,
} from '@/types/system-user'

export type UserAccessAppFilter = 'all' | SystemAppCode

export const userStatusLabels: Record<SystemUserStatus, string> = {
  ACTIVE: '正常',
  DISABLED: '禁用',
}

export const userGenderLabels: Record<SystemUserGender, string> = {
  FEMALE: '女',
  MALE: '男',
  UNKNOWN: '未填写',
}

/** 登录账号角色（含渠道用户），列表与详情的「账号类型」统一走这里取文案 */
export const accountRoleLabels: Record<FixedUserRole, string> = {
  CHANNEL_USER: '渠道用户',
  NORMAL_USER: '普通用户',
  SUPER_ADMIN: '超级管理员',
}

export const channelTypeLabels: Record<SystemChannelType, string> = {
  DEALER: '经销商',
  SALESPERSON: '业务员',
}

/**
 * 账号类型展示：`role` + 渠道类型，角色未收录时回退原始值，避免出现 `undefined · 业务员`。
 */
export function resolveAccountTypeLabel(
  role: SystemAccountRole | null | undefined,
  channelType?: SystemChannelType | null
): string {
  if (!role) {
    return ''
  }
  const roleLabel = accountRoleLabels[role] ?? role
  return channelType
    ? `${roleLabel} · ${channelTypeLabels[channelType] ?? channelType}`
    : roleLabel
}

export const appCodeLabels: Record<SystemAppCode, string> = {
  ADMIN: '管理后台',
  CLIENT: '客户端',
}

export const USER_DISABLE_HINT = '禁用后该用户将无法登录管理后台和客户端。'

export interface UserAccessTag {
  app: SystemAppCode
  label: string
}

/** 读 appAccess；后端未下发时按 role 回退，避免把双端用户判成单端 */
function accessEnabled(
  user: SystemDepartmentMember,
  app: SystemAppCode
): boolean {
  const entry = user.appAccess?.find((item) => item.app === app)
  if (entry) {
    return entry.enabled
  }
  if (app === 'ADMIN') {
    return user.role === 'SUPER_ADMIN'
  }
  return user.role === 'SUPER_ADMIN' || user.role === 'NORMAL_USER'
}

export function resolveUserAccessTags(
  user: SystemDepartmentMember
): UserAccessTag[] {
  return (['ADMIN', 'CLIENT'] as const)
    .filter((app) => accessEnabled(user, app))
    .map((app) => ({ app, label: appCodeLabels[app] }))
}

export function hasAdminAccess(user: SystemDepartmentMember): boolean {
  return accessEnabled(user, 'ADMIN')
}

/** 资料编辑只对管理后台身份开放 */
export function canEditManagedUserProfile(
  user: SystemDepartmentMember
): boolean {
  return hasAdminAccess(user)
}

/** 重置密码只对已开通管理后台的用户开放 */
export function canResetPassword(user: SystemDepartmentMember): boolean {
  return hasAdminAccess(user)
}

export function accessAppToRoleFilter(
  accessApp: UserAccessAppFilter
): SystemUserRole | undefined {
  if (accessApp === 'ADMIN') {
    return 'SUPER_ADMIN'
  }
  if (accessApp === 'CLIENT') {
    return 'NORMAL_USER'
  }
  return undefined
}

export interface UserSearchQuery {
  keyword: string
  departmentId: string
  status: 'all' | SystemUserStatus
  accessApp: UserAccessAppFilter
  includeDeleted: boolean
}

export function createUserSearchQuery(): UserSearchQuery {
  return {
    accessApp: 'all',
    departmentId: '',
    includeDeleted: false,
    keyword: '',
    status: 'all',
  }
}

/** 空值不下发，避免后端把空串当成筛选条件 */
export function toSystemUserQuery(
  query: UserSearchQuery,
  page: number,
  pageSize: number
): SystemUserQuery {
  const keyword = query.keyword.trim()
  return {
    page,
    pageSize,
    ...(keyword ? { keyword } : {}),
    ...(query.status === 'all' ? {} : { status: query.status }),
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(query.includeDeleted ? { includeDeleted: true } : {}),
    ...(accessAppToRoleFilter(query.accessApp)
      ? { role: accessAppToRoleFilter(query.accessApp) }
      : {}),
  }
}
