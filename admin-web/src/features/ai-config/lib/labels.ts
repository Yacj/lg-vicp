import type {
  AiClientApp,
  AiConversationStatus,
  AiModelTestStatus,
  AiPromptVersionStatus,
  AiProviderTestStatus,
  AiQuickPromptActionType,
  AiQuickPromptIcon,
  AiQuickPromptPosition,
  AiReasoningLevel,
  AiScene,
} from '@/types/ai'

/** 状态徽标配色，与 `@/components/ui/badge` 的 variant 对齐。 */
export type StatusTone =
  | 'success'
  | 'warning'
  | 'info'
  | 'destructive-soft'
  | 'secondary'
  | 'outline'

export interface StatusMeta {
  label: string
  tone: StatusTone
}

/** 场景元数据，严格对齐后端 AI_SCENES。 */
export const AI_SCENE_META: Record<AiScene, { label: string, description: string }> = {
  general_chat: { description: '用于普通 AI 对话', label: '通用问答' },
  project_design: { description: '用于结合项目资料分析方案', label: '项目分析' },
  material_compare: { description: '用于材料与设备对比选型', label: '材料对比' },
  product_consultation: { description: '用于单产品性能、适用场景和优势咨询', label: '产品咨询' },
  standard_qa: { description: '用于查询节能规范和技术要求', label: '规范查询' },
  report_generate: { description: '用于生成节能设计报告与文档', label: '报告生成' },
  information_extract: { description: '用于从资料中抽取结构化信息', label: '信息抽取' },
  conversation_title: { description: '根据会话首条消息自动生成简短标题（内部能力）', label: '会话标题生成' },
  knowledge_qa: { description: '用于查询图集、规范和标准', label: '知识查询' },
  thermal_calculation: { description: '用于解释热工引擎计算结果', label: '热工计算' },
  vision_understanding: { description: '用于看图观察与描述', label: '图片理解' },
}

export const AI_SCENE_VALUES = Object.keys(AI_SCENE_META) as AiScene[]

export const AI_SCENE_OPTIONS = AI_SCENE_VALUES.map((value) => ({
  label: AI_SCENE_META[value].label,
  value,
}))

export function aiSceneLabel(scene: AiScene | string | null | undefined): string {
  if (!scene) {
    return '—'
  }
  return AI_SCENE_META[scene as AiScene]?.label ?? scene
}

export function aiSceneDescription(scene: AiScene | string | null | undefined): string {
  if (!scene) {
    return ''
  }
  return AI_SCENE_META[scene as AiScene]?.description ?? ''
}

export const AI_CLIENT_APP_META: Record<AiClientApp, string> = {
  b_admin: 'B 端管理台',
  c_app: 'C 端应用',
  pc_ai: 'PC AI 工作台',
}

export const AI_CLIENT_APP_OPTIONS = (
  Object.keys(AI_CLIENT_APP_META) as AiClientApp[]
).map((value) => ({ label: AI_CLIENT_APP_META[value], value }))

export function aiClientAppLabel(value: AiClientApp | string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return AI_CLIENT_APP_META[value as AiClientApp] ?? value
}

export const AI_REASONING_LEVEL_META: Record<
  AiReasoningLevel,
  { label: string, hint: string }
> = {
  LOW: { hint: '适合简单任务，响应更快', label: '低' },
  HIGH: { hint: '适合日常 AI 任务', label: '高' },
  MAX: { hint: '适合复杂分析任务，通常成本和耗时更高', label: '最高' },
}

export const AI_REASONING_LEVEL_OPTIONS = (
  Object.keys(AI_REASONING_LEVEL_META) as AiReasoningLevel[]
).map((value) => ({
  label: AI_REASONING_LEVEL_META[value].label,
  value,
}))

export function aiReasoningLevelLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return AI_REASONING_LEVEL_META[value as AiReasoningLevel]?.label ?? value
}

/** 服务商最近一次连接测试结果。 */
export function aiProviderTestMeta(status: AiProviderTestStatus | null): StatusMeta {
  if (status === 'OK') {
    return { label: '成功', tone: 'success' }
  }
  if (status === 'FAILED') {
    return { label: '失败', tone: 'destructive-soft' }
  }
  return { label: '未测试', tone: 'secondary' }
}

/** 模型准入检测状态。 */
export function aiModelTestMeta(status: AiModelTestStatus | null): StatusMeta {
  if (status === 'PASSED') {
    return { label: '检测通过', tone: 'success' }
  }
  if (status === 'FAILED') {
    return { label: '检测异常', tone: 'destructive-soft' }
  }
  return { label: '未检测', tone: 'secondary' }
}

/** 提示词版本状态。 */
export function aiPromptVersionMeta(status: AiPromptVersionStatus | null): StatusMeta {
  if (status === 'PUBLISHED') {
    return { label: '已发布', tone: 'success' }
  }
  if (status === 'DISABLED') {
    return { label: '已停用', tone: 'secondary' }
  }
  if (status === 'DRAFT') {
    return { label: '草稿', tone: 'warning' }
  }
  return { label: '无版本', tone: 'secondary' }
}

/** 会话状态。 */
export function aiConversationStatusMeta(status: AiConversationStatus | null): StatusMeta {
  return status === 'deleted'
    ? { label: '已删除', tone: 'secondary' }
    : { label: '正常', tone: 'success' }
}

export const AI_QUICK_PROMPT_POSITION_META: Record<AiQuickPromptPosition, string> = {
  AI_HOME: '筑小格首页',
  PROJECT_AI: '项目AI',
}

export const AI_QUICK_PROMPT_POSITION_OPTIONS = (
  Object.keys(AI_QUICK_PROMPT_POSITION_META) as AiQuickPromptPosition[]
).map((value) => ({ label: AI_QUICK_PROMPT_POSITION_META[value], value }))

export function aiQuickPromptPositionLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return AI_QUICK_PROMPT_POSITION_META[value as AiQuickPromptPosition] ?? value
}

export const AI_QUICK_PROMPT_ICON_META: Record<
  AiQuickPromptIcon,
  { label: string, mark: string }
> = {
  book: { label: '图集', mark: '图' },
  calc: { label: '计算', mark: '算' },
  chat: { label: '对话', mark: '问' },
  compare: { label: '对比', mark: '比' },
  material: { label: '材料', mark: '材' },
  project: { label: '项目', mark: '项' },
  standard: { label: '标准', mark: '标' },
}

export const AI_QUICK_PROMPT_ICON_OPTIONS = (
  Object.keys(AI_QUICK_PROMPT_ICON_META) as AiQuickPromptIcon[]
).map((value) => ({ label: AI_QUICK_PROMPT_ICON_META[value].label, value }))

export function aiQuickPromptIconLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return AI_QUICK_PROMPT_ICON_META[value as AiQuickPromptIcon]?.label ?? value
}

export function aiQuickPromptIconMark(value: string | null | undefined): string {
  if (!value) {
    return '问'
  }
  return AI_QUICK_PROMPT_ICON_META[value as AiQuickPromptIcon]?.mark ?? '问'
}

export const AI_QUICK_PROMPT_ACTION_META: Record<AiQuickPromptActionType, string> = {
  AUTO: '自动识别',
  KNOWLEDGE: '知识检索',
  PROJECT: '项目资料',
  THERMAL: '热工计算',
  REPORT: '报告生成',
}

export const AI_QUICK_PROMPT_ACTION_OPTIONS = (
  Object.keys(AI_QUICK_PROMPT_ACTION_META) as AiQuickPromptActionType[]
).map((value) => ({ label: AI_QUICK_PROMPT_ACTION_META[value], value }))

export function aiQuickPromptActionLabel(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  return AI_QUICK_PROMPT_ACTION_META[value as AiQuickPromptActionType] ?? value
}

/** 内容围栏匹配方式。 */
export function aiContentFilterMatchLabel(value: string | null | undefined): string {
  return value === 'REGEX' ? '正则匹配' : '包含匹配'
}
