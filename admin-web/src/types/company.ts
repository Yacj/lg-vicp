/**
 * 企业信息契约（后端前缀 `/api/v1/platform/company`）。
 *
 * 只包含对外展示所需字段：名称/简称/Logo/简介/官网 + 资质证书。
 * 工商、银行、联系人等历史字段不进入本契约，后端 DTO 也不返回。
 */
export interface CompanyQualification {
  id: string
  name: string
  fileId: string | null
  certificateNo: string | null
  /** YYYY-MM-DD */
  expireDate: string | null
  sortOrder: number
  previewUrl: string | null
  mimeType: string | null
}

export interface CompanyProfile {
  id: string | null
  name: string
  shortName: string | null
  logoFileId: string | null
  description: string | null
  website: string | null
  logoPreviewUrl: string | null
  qualifications: CompanyQualification[]
  updatedAt: string | null
}

export interface CompanyProfileUpdate {
  name: string
  shortName?: string | null
  logoFileId?: string | null
  description?: string | null
  website?: string | null
}

export interface CompanyQualificationWrite {
  name: string
  fileId: string
  certificateNo?: string | null
  expireDate?: string | null
  sortOrder?: number
}

export interface CompanyQualificationUpdate {
  name?: string
  fileId?: string
  certificateNo?: string | null
  expireDate?: string | null
  sortOrder?: number
}

export interface CompanyQualificationListResult {
  items: CompanyQualification[]
}

export interface CompanyMutationMessage {
  message: string
}

/** 企业信息权限码（与后端 `md-permissions.ts` 一致） */
export const COMPANY_PERMISSIONS = {
  approve: 'system:md:enterprise:approve',
  create: 'system:md:enterprise:add',
  delete: 'system:md:enterprise:remove',
  update: 'system:md:enterprise:edit',
  view: 'system:md:enterprise:list',
} as const

/** Logo 只允许图片，资质附件允许图片或 PDF（后端 company-files.ts 同源） */
export const COMPANY_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/svg+xml',
] as const

export const COMPANY_QUALIFICATION_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'application/pdf',
] as const

export const COMPANY_LOGO_MAX_BYTES = 5 * 1024 * 1024
export const COMPANY_QUALIFICATION_MAX_BYTES = 20 * 1024 * 1024
