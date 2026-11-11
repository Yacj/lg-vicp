/**
 * 报告管理与报告模板的展示元数据与判定（纯函数，无副作用）。
 *
 * 判定口径对齐后端：
 * - 报告状态 `reportStatusEnum`：DRAFT/QUEUED/GENERATING/READY/FAILED/CANCELLED/PENDING_REVIEW/APPROVED/REJECTED
 * - 「已发布」由终态 + `publishedAt` 派生，后端没有独立 PUBLISHED 状态
 * - 模板报告状态 `templateReportStatuses` 无 CANCELLED
 */
import type { ReportExportFormat, ReportStatus, ReportType, ShareLink } from '@/types/report'
import type { TemplateReportStatus } from '@/types/report-center'

export type ReportBadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'success'
  | 'warning'
  | 'info'
  | 'destructive-soft'

export interface ReportStateMeta {
  label: string
  variant: ReportBadgeVariant
  /** 非终态需要轮询详情 */
  terminal: boolean
}

/** 需审核的报告类型，对齐后端 reportTypeRequiresReview。 */
const REVIEW_REQUIRED_TYPES = new Set([
  'technical_scheme',
  'project_brief',
  'material_compare',
  'TEMPLATE',
])

export const REPORT_TYPE_META: Record<
  ReportType,
  { label: string, description: string }
> = {
  technical_scheme: {
    description: '覆盖封面、项目概况、方案、计算、对比、引用依据与免责声明的完整技术报告',
    label: '综合技术方案报告',
  },
  project_brief: {
    description: '面向项目沟通的精简方案报告，不含完整计算过程',
    label: '项目方案简报',
  },
  material_compare: {
    description: 'VICP 与竞品材料对比结论报告，可不关联项目',
    label: '材料对比报告',
  },
  ai_conversation: {
    description: '将 AI 会话回答整理为可读报告，可不关联项目',
    label: 'AI对话整理报告',
  },
  energy_design: {
    description: '历史 AI 报告类型，兼容已有生成与导出',
    label: '建筑节能设计报告',
  },
  design_note: {
    description: '历史 AI 报告类型，兼容已有生成与导出',
    label: 'VICP 设计说明',
  },
  marketing_copy: {
    description: '历史 AI 报告类型，兼容已有生成与导出',
    label: 'VICP 项目说明',
  },
  TEMPLATE: {
    description: '历史模板报告类型，兼容已有快照与审核',
    label: '工程报告',
  },
}

export const REPORT_STATE_META: Record<ReportStatus, ReportStateMeta> = {
  APPROVED: { label: '已通过', terminal: true, variant: 'success' },
  CANCELLED: { label: '已取消', terminal: true, variant: 'secondary' },
  DRAFT: { label: '草稿', terminal: true, variant: 'secondary' },
  FAILED: { label: '生成失败', terminal: true, variant: 'destructive-soft' },
  GENERATING: { label: '生成中', terminal: false, variant: 'info' },
  PENDING_REVIEW: { label: '待审核', terminal: true, variant: 'warning' },
  QUEUED: { label: '排队中', terminal: false, variant: 'warning' },
  READY: { label: '已完成', terminal: true, variant: 'success' },
  REJECTED: { label: '已驳回', terminal: true, variant: 'destructive-soft' },
}

/** 展示用状态：终态 + 已发布时统一显示「已发布」。 */
export function reportStateMeta(report: {
  status: ReportStatus
  publishedAt: string | null
}): ReportStateMeta {
  if (
    report.publishedAt &&
    (report.status === 'READY' || report.status === 'APPROVED')
  ) {
    return { label: '已发布', terminal: true, variant: 'success' }
  }
  return REPORT_STATE_META[report.status] ?? {
    label: '状态待更新',
    terminal: true,
    variant: 'default',
  }
}

export function isReportInProgress(status: ReportStatus): boolean {
  return status === 'QUEUED' || status === 'GENERATING'
}

/** 仅草稿与失败可重新生成（后端 POST /reports/:id/generate 约束）。 */
export function canRegenerateReport(status: ReportStatus): boolean {
  return status === 'DRAFT' || status === 'FAILED'
}

export function reportTypeRequiresReview(type: string): boolean {
  return REVIEW_REQUIRED_TYPES.has(type)
}

/** 可发布：AI 报告 READY；模板类报告需先审核通过（APPROVED）；已发布不可重复发布。 */
export function canPublishReport(report: {
  status: ReportStatus
  publishedAt: string | null
  reportType: string
}): boolean {
  if (report.publishedAt) {
    return false
  }
  if (reportTypeRequiresReview(report.reportType)) {
    return report.status === 'APPROVED'
  }
  return report.status === 'READY'
}

export function canSubmitReportReview(report: {
  status: ReportStatus
  reportType: string
}): boolean {
  return reportTypeRequiresReview(report.reportType) && report.status === 'READY'
}

export function canApproveOrRejectReport(status: ReportStatus): boolean {
  return status === 'PENDING_REVIEW'
}

export function getReportTypeLabel(
  type: string,
  catalog: readonly { code: string, name: string }[] = []
): string {
  const fromCatalog = catalog.find((item) => item.code === type)?.name
  if (fromCatalog) {
    return fromCatalog
  }
  return REPORT_TYPE_META[type as ReportType]?.label ?? '报告'
}

export const REPORT_ARTIFACT_LABELS = {
  HTML: '网页',
  IMAGE: '图片',
  PDF: 'PDF',
  WORD: 'Word',
} as const

export const REPORT_EXPORT_FORMAT_LABELS: Record<ReportExportFormat, string> = {
  DOCX: 'Word',
  PDF: 'PDF',
}

export type ShareState = 'enabled' | 'disabled' | 'expired' | 'exhausted'

/** 分享有效性：enabled + 未过期 + 未达访问上限。 */
export function shareState(
  share: Pick<ShareLink, 'enabled' | 'expiresAt' | 'maxViews' | 'viewCount'>
): ShareState {
  if (!share.enabled) {
    return 'disabled'
  }
  if (share.expiresAt && new Date(share.expiresAt).getTime() <= Date.now()) {
    return 'expired'
  }
  if (
    share.maxViews !== null &&
    share.maxViews !== undefined &&
    share.viewCount >= share.maxViews
  ) {
    return 'exhausted'
  }
  return 'enabled'
}

export const SHARE_STATE_META: Record<
  ShareState,
  { label: string, variant: ReportBadgeVariant }
> = {
  disabled: { label: '已禁用', variant: 'secondary' },
  enabled: { label: '有效', variant: 'success' },
  exhausted: { label: '次数用完', variant: 'warning' },
  expired: { label: '已过期', variant: 'warning' },
}

/** 公开访问路径补全为完整链接。 */
export function shareFullUrl(sharePath: string): string {
  return `${window.location.origin}${sharePath}`
}

// ===== 模板报告 / 报告模板 =====

export const TEMPLATE_REPORT_STATE_META: Record<
  TemplateReportStatus,
  ReportStateMeta
> = {
  APPROVED: { label: '已通过', terminal: true, variant: 'success' },
  DRAFT: { label: '草稿', terminal: true, variant: 'secondary' },
  FAILED: { label: '生成失败', terminal: true, variant: 'destructive-soft' },
  GENERATING: { label: '生成中', terminal: false, variant: 'info' },
  PENDING_REVIEW: { label: '待审核', terminal: true, variant: 'warning' },
  QUEUED: { label: '排队中', terminal: false, variant: 'warning' },
  READY: { label: '已生成', terminal: true, variant: 'success' },
  REJECTED: { label: '已驳回', terminal: true, variant: 'destructive-soft' },
}

/** 模板版本状态（`md_review_status`），与报告状态是两套枚举。 */
export const TEMPLATE_STATUS_META: Record<
  string,
  { label: string, variant: ReportBadgeVariant }
> = {
  APPROVED: { label: '已审批', variant: 'info' },
  DISABLED: { label: '已停用', variant: 'secondary' },
  DRAFT: { label: '草稿', variant: 'secondary' },
  PENDING_REVIEW: { label: '待审核', variant: 'warning' },
  PUBLISHED: { label: '已发布', variant: 'success' },
  REJECTED: { label: '已驳回', variant: 'destructive-soft' },
}

export const REPORT_SECTION_LABELS: Record<string, string> = {
  acceptance: '验收与结论',
  candidates: '候选方案',
  comparison: '对比分析',
  construction: '构造做法',
  disclaimer: '免责声明',
  enterprise: '企业信息',
  nodes: '热桥节点',
  project: '项目概况',
  selection: '选型结论',
  sources: '引用来源',
  standards: '依据标准',
  thermal: '热工计算',
}

export function reportSectionLabel(key: string): string {
  return REPORT_SECTION_LABELS[key] ?? key
}

/** 模板可执行动作（按 `md_review_status` 推导，提交/发布前先做结构校验）。 */
export function templateActions(status: string): {
  canEdit: boolean
  canSubmit: boolean
  canApprove: boolean
  canReject: boolean
  canPublish: boolean
  canDisable: boolean
  canNewVersion: boolean
  canDelete: boolean
} {
  return {
    canApprove: status === 'PENDING_REVIEW',
    canDelete: status === 'DRAFT' || status === 'REJECTED' || status === 'DISABLED',
    canDisable: status === 'PUBLISHED',
    canEdit: status === 'DRAFT' || status === 'REJECTED',
    canNewVersion: status === 'PUBLISHED' || status === 'DISABLED',
    canPublish: status === 'APPROVED',
    canReject: status === 'PENDING_REVIEW',
    canSubmit: status === 'DRAFT' || status === 'REJECTED',
  }
}

/** 报告设置版式示意固定文案。 */
export const REPORT_SETTINGS_COVER_FALLBACK = 'VICP智能技术方案'
export const REPORT_SETTINGS_PREVIEW_NOTICE =
  '这是按当前设置的版式示意，不是正式报告文件。'
export const REPORT_SETTINGS_SECTION_HIDDEN_HINT = '按设置不输出'
