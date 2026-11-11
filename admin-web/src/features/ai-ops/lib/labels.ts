import { format } from 'date-fns'
import type {
  AiClientApp,
  AiConversationStatus,
  AiFeedbackReaction,
  AiMessageRole,
  AiMessageStatus,
  AiReasoningMode,
  AiScene,
} from '@/types/ai'
import { getAiSceneLabel } from '@/lib/project'

const AI_SCENES: AiScene[] = [
  'general_chat',
  'project_design',
  'material_compare',
  'product_consultation',
  'standard_qa',
  'report_generate',
  'information_extract',
  'conversation_title',
  'knowledge_qa',
  'thermal_calculation',
  'vision_understanding',
]

/** AI 场景选项，顺序与后端枚举一致。 */
export const AI_SCENE_OPTIONS: { label: string; value: AiScene }[] =
  AI_SCENES.map((scene) => ({ label: getAiSceneLabel(scene), value: scene }))

export const CLIENT_APP_LABELS: Record<AiClientApp, string> = {
  b_admin: 'B 端管理台',
  c_app: 'C 端应用',
  pc_ai: 'PC AI 工作台',
}

export const REACTION_LABELS: Record<AiFeedbackReaction, string> = {
  DISLIKE: '点踩',
  LIKE: '点赞',
}

export const MESSAGE_ROLE_LABELS: Record<AiMessageRole, string> = {
  ASSISTANT: '助手',
  SYSTEM: '系统',
  TOOL: '工具',
  USER: '用户',
}

export const MESSAGE_STATUS_LABELS: Record<AiMessageStatus, string> = {
  COMPLETED: '已完成',
  FAILED: '失败',
  PENDING: '排队中',
  STOPPED: '已停止',
  STREAMING: '生成中',
}

export const REASONING_MODE_LABELS: Record<AiReasoningMode, string> = {
  OFF: '快速回答',
  ON: '深度分析',
}

export const CONVERSATION_STATUS_LABELS: Record<AiConversationStatus, string> =
  {
    active: '正常',
    deleted: '已删除',
  }

export const USER_ROLE_LABELS: Record<string, string> = {
  CHANNEL_USER: '渠道用户',
  NORMAL_USER: '普通用户',
  SUPER_ADMIN: '超级管理员',
}

export const CHANNEL_TYPE_LABELS: Record<string, string> = {
  DEALER: '经销商',
  SALESPERSON: '业务员',
}

export const REPORT_STATUS_LABELS: Record<string, string> = {
  APPROVED: '已通过',
  CANCELLED: '已取消',
  DRAFT: '草稿',
  FAILED: '失败',
  GENERATING: '生成中',
  PENDING_REVIEW: '待审核',
  QUEUED: '排队中',
  READY: '已完成',
  REJECTED: '已驳回',
}

export function clientAppLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return CLIENT_APP_LABELS[value as AiClientApp] ?? value
}

export function feedbackReactionLabel(
  value: string | null | undefined
): string {
  if (!value) {
    return '未选择'
  }
  return REACTION_LABELS[value as AiFeedbackReaction] ?? value
}

export function messageRoleLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return MESSAGE_ROLE_LABELS[value as AiMessageRole] ?? value
}

export function messageStatusLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return MESSAGE_STATUS_LABELS[value as AiMessageStatus] ?? value
}

export function reasoningModeLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return REASONING_MODE_LABELS[value as AiReasoningMode] ?? value
}

export function conversationStatusLabel(
  value: string | null | undefined
): string {
  if (!value) {
    return '—'
  }
  return CONVERSATION_STATUS_LABELS[value as AiConversationStatus] ?? value
}

export function userRoleLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return USER_ROLE_LABELS[value] ?? value
}

export function channelTypeLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return CHANNEL_TYPE_LABELS[value] ?? value
}

export function reportStatusLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return REPORT_STATUS_LABELS[value] ?? value
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'HH:mm:ss')
}

export function formatDuration(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return '—'
  }
  if (value < 1000) {
    return `${value} ms`
  }
  return `${(value / 1000).toFixed(1)} s`
}

/** 长文本摘要：折叠空白并截断，用于表格单元格。 */
export function summarizeText(
  value: string | null | undefined,
  maxLength = 80
): string {
  if (!value) {
    return '—'
  }
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
}
