/**
 * 知识中心展示投影：只做「枚举 → 中文 / 语义色 / 派生判断」，不含请求与 React。
 *
 * 一条硬规则：状态文案以 `KnowledgeUserStatus` 为准（后端折叠过的用户视角），
 * 版本工作流状态只在上层「版本」区块展示，两者不互相推导。
 */
import { format } from 'date-fns'
import type {
  KnowledgeAiAvailabilityStatus,
  KnowledgePageRecognitionSummary,
  KnowledgeVersionIndex,
  KnowledgeWorkspace,
  KnowledgeCategory,
  KnowledgeCrawlerSource,
  KnowledgeDocType,
  KnowledgeDocument,
  KnowledgeDocumentHealthStatus,
  KnowledgeEvaluationJudgement,
  KnowledgeParsingJobStatus,
  KnowledgeTermType,
  KnowledgeVersionStatus,
  KnowledgeUserStatus,
} from '@/types/knowledge'

export type BadgeTone =
  | 'success'
  | 'warning'
  | 'info'
  | 'secondary'
  | 'destructive-soft'

export interface StatusMeta {
  label: string
  tone: BadgeTone
}

export const knowledgeDocTypeLabels: Record<KnowledgeDocType, string> = {
  SPECIFICATION: '规范',
  DETAIL_ATLAS: '图集',
  STANDARD: '标准',
  APPLICATION_GUIDE: '应用指南',
  MATERIAL_COMPARISON: '材料对比资料',
  COMPANY_PROFILE: '企业资料',
  THERMAL_FORMULA: '热工资料',
  OTHER: '其他',
}

export function knowledgeDocTypeLabel(value: string | null | undefined): string {
  if (value && value in knowledgeDocTypeLabels) {
    return knowledgeDocTypeLabels[value as KnowledgeDocType]
  }
  return '其他'
}

const USER_STATUS_META: Record<KnowledgeUserStatus, StatusMeta> = {
  PENDING_PARSE: { label: '待解析', tone: 'secondary' },
  PARSING: { label: '解析中', tone: 'info' },
  READY_TO_VERIFY: { label: '待核对', tone: 'warning' },
  READY: { label: '内容已准备', tone: 'success' },
  PARSE_FAILED: { label: '解析失败', tone: 'destructive-soft' },
  SEARCHABLE_FILE_REQUIRED: {
    label: '需要补充可搜索文字',
    tone: 'warning',
  },
}

export function knowledgeUserStatusMeta(
  value: string | null | undefined
): StatusMeta {
  if (value && value in USER_STATUS_META) {
    return USER_STATUS_META[value as KnowledgeUserStatus]
  }
  return { label: '待解析', tone: 'secondary' }
}

const VERSION_STATUS_META: Record<KnowledgeVersionStatus, StatusMeta> = {
  DRAFT: { label: '草稿', tone: 'secondary' },
  APPROVED: { label: '已审核', tone: 'info' },
  PUBLISHED: { label: '已发布', tone: 'success' },
  DISABLED: { label: '已停用', tone: 'warning' },
}

export function knowledgeVersionStatusMeta(
  value: string | null | undefined
): StatusMeta {
  if (value && value in VERSION_STATUS_META) {
    return VERSION_STATUS_META[value as KnowledgeVersionStatus]
  }
  return { label: '未知', tone: 'secondary' }
}

const PARSE_STATUS_META: Record<string, StatusMeta> = {
  PENDING: { label: '待解析', tone: 'secondary' },
  PARSING: { label: '解析中', tone: 'info' },
  PARSED: { label: '解析完成', tone: 'success' },
  PARTIAL: { label: '部分解析', tone: 'warning' },
  OCR_REQUIRED: { label: '需要识别文字', tone: 'warning' },
  FAILED: { label: '解析失败', tone: 'destructive-soft' },
  NO_TEXT_LAYER: { label: '无可提取文字', tone: 'warning' },
  SEARCH_SOURCE_REQUIRED: { label: '需要可搜索文件', tone: 'warning' },
}

export function knowledgeParseStatusMeta(
  value: string | null | undefined
): StatusMeta {
  return (
    (value ? PARSE_STATUS_META[value] : null) ?? {
      label: '未知',
      tone: 'secondary',
    }
  )
}

const HEALTH_STATUS_META: Record<KnowledgeDocumentHealthStatus, StatusMeta> = {
  NEEDS_ACTION: { label: '需要处理', tone: 'destructive-soft' },
  READY: { label: '可发布', tone: 'success' },
  BROWSE_ONLY: { label: '仅可浏览', tone: 'warning' },
  PUBLISHED: { label: '已发布', tone: 'success' },
  PENDING_REVIEW: { label: '待审核', tone: 'info' },
}

export function knowledgeHealthStatusMeta(
  value: string | null | undefined
): StatusMeta {
  if (value && value in HEALTH_STATUS_META) {
    return HEALTH_STATUS_META[value as KnowledgeDocumentHealthStatus]
  }
  return { label: '未知', tone: 'secondary' }
}

const AI_AVAILABILITY_LABELS: Record<KnowledgeAiAvailabilityStatus, string> = {
  AVAILABLE: '可用于问答',
  BROWSE_ONLY: '仅可浏览',
  UNAVAILABLE: '不可用于问答',
}

export function knowledgeAiAvailabilityLabel(
  value: string | null | undefined
): string {
  if (value && value in AI_AVAILABILITY_LABELS) {
    return AI_AVAILABILITY_LABELS[value as KnowledgeAiAvailabilityStatus]
  }
  return '不可用于问答'
}

export const knowledgeTermTypeLabels: Record<KnowledgeTermType, string> = {
  KEYWORD: '关键词',
  SYNONYM: '同义词',
  ENTITY: '实体',
  CLAUSE_NO: '条款号',
}

export function knowledgeTermTypeLabel(
  value: string | null | undefined
): string {
  if (value && value in knowledgeTermTypeLabels) {
    return knowledgeTermTypeLabels[value as KnowledgeTermType]
  }
  return '关键词'
}

const JOB_STATUS_META: Record<KnowledgeParsingJobStatus, StatusMeta> = {
  QUEUED: { label: '排队中', tone: 'secondary' },
  ACTIVE: { label: '执行中', tone: 'info' },
  COMPLETED: { label: '已完成', tone: 'success' },
  FAILED: { label: '失败', tone: 'destructive-soft' },
  OCR_REQUIRED: { label: '需要识别文字', tone: 'warning' },
}

export function knowledgeParsingJobStatusMeta(
  value: string | null | undefined
): StatusMeta {
  if (value && value in JOB_STATUS_META) {
    return JOB_STATUS_META[value as KnowledgeParsingJobStatus]
  }
  return { label: '未知', tone: 'secondary' }
}

export function knowledgeParsingStageLabel(
  stage: string | null | undefined
): string {
  const map: Record<string, string> = {
    QUEUED: '排队等待处理',
    PARSING: '正在处理页面内容',
    CHUNKING: '正在整理章节和内容',
    COMPLETED: '解析完成',
    FAILED: '解析失败',
    OCR_REQUIRED: '需要补充可搜索文字',
  }
  return (stage ? map[stage] : null) ?? '正在识别文档章节和内容'
}

export const knowledgeEvaluationJudgementMeta: Record<
  KnowledgeEvaluationJudgement,
  StatusMeta
> = {
  PENDING: { label: '待判定', tone: 'secondary' },
  APPROVED: { label: '通过', tone: 'success' },
  PARTIAL: { label: '部分通过', tone: 'warning' },
  REJECTED: { label: '不通过', tone: 'destructive-soft' },
}

export function knowledgeCrawlerStatusMeta(
  source: Pick<KnowledgeCrawlerSource, 'enabled' | 'lastCrawlStatus'>
): StatusMeta {
  if (!source.enabled) {
    return { label: '已停用', tone: 'secondary' }
  }
  if (source.lastCrawlStatus === 'SUCCESS') {
    return { label: '最近成功', tone: 'success' }
  }
  if (source.lastCrawlStatus === 'FAILED') {
    return { label: '最近失败', tone: 'destructive-soft' }
  }
  return { label: '未运行', tone: 'info' }
}

/* ===== 分类树 ===== */

export interface CategoryOption {
  label: string
  value: string
  depth: number
}

/** 扁平列表按 parentId 建树后展开成选项；孤儿节点按根节点处理，不丢数据 */
export function buildCategoryOptions(
  items: readonly KnowledgeCategory[],
  excludeId?: string | null
): CategoryOption[] {
  const excluded = new Set<string>()
  if (excludeId) {
    excluded.add(excludeId)
    // 排除自身子树，避免把分类挂到自己的后代下
    let grew = true
    while (grew) {
      grew = false
      for (const item of items) {
        if (item.parentId && excluded.has(item.parentId) && !excluded.has(item.id)) {
          excluded.add(item.id)
          grew = true
        }
      }
    }
  }

  const childrenOf = new Map<string | null, KnowledgeCategory[]>()
  for (const item of items) {
    if (excluded.has(item.id)) {
      continue
    }
    const key = item.parentId ?? null
    const bucket = childrenOf.get(key) ?? []
    bucket.push(item)
    childrenOf.set(key, bucket)
  }

  const result: CategoryOption[] = []
  const visited = new Set<string>()

  const walk = (parentId: string | null, depth: number) => {
    const bucket = [...(childrenOf.get(parentId) ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh')
    )
    for (const item of bucket) {
      if (visited.has(item.id)) {
        continue
      }
      visited.add(item.id)
      result.push({
        depth,
        label: `${'　'.repeat(depth)}${item.name}`,
        value: item.id,
      })
      walk(item.id, depth + 1)
    }
  }

  walk(null, 0)

  // 孤儿 / 成环：父节点被排除或不存在时仍要能看到
  for (const item of items) {
    if (!excluded.has(item.id) && !visited.has(item.id)) {
      visited.add(item.id)
      result.push({ depth: 0, label: item.name, value: item.id })
    }
  }

  return result
}

export interface CategoryTreeRow extends KnowledgeCategory {
  depth: number
  childCount: number
}

/**
 * 扁平分类 → 深度优先行序。孤儿（父节点不存在）与成环节点一律按根节点兜底，
 * 宁可缩进不对也不能丢数据。
 */
export function flattenCategoryTree(
  items: readonly KnowledgeCategory[]
): CategoryTreeRow[] {
  const childrenOf = new Map<string | null, KnowledgeCategory[]>()
  const known = new Set(items.map((item) => item.id))
  for (const item of items) {
    const parentId = item.parentId && known.has(item.parentId) ? item.parentId : null
    const bucket = childrenOf.get(parentId) ?? []
    bucket.push(item)
    childrenOf.set(parentId, bucket)
  }

  const rows: CategoryTreeRow[] = []
  const visited = new Set<string>()

  const walk = (parentId: string | null, depth: number) => {
    const bucket = [...(childrenOf.get(parentId) ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh')
    )
    for (const item of bucket) {
      if (visited.has(item.id)) {
        continue
      }
      visited.add(item.id)
      rows.push({
        ...item,
        childCount: (childrenOf.get(item.id) ?? []).length,
        depth,
      })
      walk(item.id, depth + 1)
    }
  }

  walk(null, 0)

  for (const item of items) {
    if (!visited.has(item.id)) {
      visited.add(item.id)
      rows.push({ ...item, childCount: 0, depth: 0 })
    }
  }

  return rows
}

export function knowledgeCategoryName(
  items: readonly KnowledgeCategory[],
  id: string | null | undefined
): string {
  if (!id) {
    return ''
  }
  return items.find((item) => item.id === id)?.name ?? ''
}

/** 健康阻断/警告原样展示（后端给的是中文），只做去重与去空 */
export function knowledgeHealthMessages(
  messages: readonly (string | null | undefined)[] | null | undefined
): string[] {
  if (!messages) {
    return []
  }
  return [...new Set(messages.map((item) => item?.trim() ?? '').filter(Boolean))]
}

/* ===== 展示辅助 ===== */

export function formatKnowledgeDate(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd')
}

export function formatKnowledgeDateTime(
  value: string | null | undefined
): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function formatKnowledgePageCount(
  value: number | null | undefined
): string {
  return value == null ? '—' : `${value} 页`
}

/** 列表卡片的封面占位文案：优先文件后缀，其次文档类型 */
export function knowledgeCoverKind(
  document: Pick<KnowledgeDocument, 'title' | 'docType'>
): string {
  const title = document.title.toLowerCase()
  if (title.endsWith('.pdf')) {
    return 'PDF'
  }
  if (title.endsWith('.docx') || title.endsWith('.doc')) {
    return 'Word'
  }
  return knowledgeDocTypeLabel(document.docType)
}

/** 版本可编辑的唯一判据：草稿状态。审核中 / 已发布一律只读。 */
export function isKnowledgeVersionEditable(
  status: string | null | undefined
): boolean {
  return status === 'DRAFT'
}

/**
 * 是否可以「修改内容」（从已发布/停用版本派生新草稿）。
 * 已有草稿时直接编辑即可，不再派生，否则后端会回 DRAFT_EXISTS。
 */
export function canCloneKnowledgeVersion(input: {
  currentVersionStatus: string | null | undefined
  hasPublishedOrRetained: boolean
}): boolean {
  if (input.currentVersionStatus === 'DRAFT') {
    return false
  }
  return input.hasPublishedOrRetained
}

/* ===== 资料生命周期（概览 / 流程步骤） ===== */

export interface KnowledgeIndexMeta extends StatusMeta {
  hint: string
}

const INDEX_STATUS_META: Record<string, StatusMeta> = {
  INDEX_PENDING: { label: '待更新', tone: 'warning' },
  INDEXING: { label: '更新中', tone: 'info' },
  INDEX_READY: { label: '已准备好', tone: 'success' },
  INDEX_FAILED: { label: '更新失败', tone: 'destructive-soft' },
}

/** 索引已就绪但内容变更后要显示「需要更新」，与发布门禁同一口径 */
export function knowledgeIndexMeta(
  index: KnowledgeVersionIndex | null | undefined
): KnowledgeIndexMeta {
  if (!index) {
    return { hint: '', label: '读取中', tone: 'info' }
  }
  const base = INDEX_STATUS_META[index.indexStatus] ?? {
    label: '未知',
    tone: 'secondary' as const,
  }
  if (index.indexStatus === 'INDEX_READY' && isKnowledgeIndexStale(index)) {
    return { ...base, hint: '资料内容已变化，请更新问答内容。', label: '需要更新', tone: 'warning' }
  }
  if (index.indexStatus === 'INDEX_PENDING' && index.indexBuiltAt) {
    return { ...base, hint: '资料内容已变化，请更新问答内容。' }
  }
  if (index.indexStatus === 'INDEX_FAILED') {
    return { ...base, hint: '问答内容更新失败，请重试。' }
  }
  return { ...base, hint: '' }
}

export function isKnowledgeIndexStale(
  index: KnowledgeVersionIndex | null | undefined
): boolean {
  if (!index) {
    return false
  }
  return index.indexDirty || index.indexRevision !== index.contentRevision
}

export function isKnowledgeIndexReady(
  index: KnowledgeVersionIndex | null | undefined
): boolean {
  return Boolean(
    index && index.indexStatus === 'INDEX_READY' && !isKnowledgeIndexStale(index)
  )
}

export type KnowledgeFlowState = 'done' | 'active' | 'todo' | 'error'

export interface KnowledgeFlowStep {
  label: string
  detail: string
  state: KnowledgeFlowState
}

/** 已出识别结果的页面数（已确认 + 待核对 + 失败）；不含排队 / 识别中 / 缺页面图 */
export function recognitionResolvedCount(
  summary: KnowledgePageRecognitionSummary | null | undefined
): number {
  if (!summary) {
    return 0
  }
  return summary.confirmed + summary.reviewRequired + summary.failed
}

export function isRecognitionSettled(
  summary: KnowledgePageRecognitionSummary | null | undefined
): boolean {
  if (!summary || summary.total === 0) {
    return false
  }
  return summary.pending === 0 && summary.processing === 0 && summary.missingImage === 0
}

export function isRecognitionConfirmed(
  summary: KnowledgePageRecognitionSummary | null | undefined
): boolean {
  return Boolean(summary && summary.total > 0 && summary.confirmed === summary.total)
}

export interface KnowledgeFlowInput {
  workspace: KnowledgeWorkspace | null
  index: KnowledgeVersionIndex | null
  recognitionSummary: KnowledgePageRecognitionSummary | null
}

/**
 * 资料生命周期五步：上传资料 → AI 识别 → 核对内容 → 准备问答内容 → 发布。
 * 文件流程与页面流程分开算：文件看解析状态，页面看识别汇总。
 */
export function buildKnowledgeFlowSteps(
  input: KnowledgeFlowInput
): KnowledgeFlowStep[] {
  const { workspace, index, recognitionSummary: rec } = input
  const pageCount = workspace?.summary.pageCount ?? 0
  const published = workspace?.currentVersion?.status === 'PUBLISHED'
  const uploaded = pageCount > 0
  const indexReady = isKnowledgeIndexReady(index)
  const canPublish = Boolean(workspace?.summary.canPublish)

  if (workspace?.summary.contentSource === 'ORIGINAL_FILE') {
    const parseStatus = workspace.currentVersion?.parseStatus
    const parsed = parseStatus === 'PARSED' || parseStatus === 'PARTIAL'
    const failed = parseStatus === 'FAILED'
    return [
      {
        detail: workspace.primaryFile?.name ?? '待上传',
        label: '上传文件',
        state: workspace.primaryFile ? 'done' : 'active',
      },
      {
        detail: failed ? '解析失败' : parsed ? '已完成' : '进行中',
        label: '解析内容',
        state: failed ? 'error' : parsed ? 'done' : 'active',
      },
      {
        detail: pageCount > 0 ? `${pageCount} 页` : '查看提取内容',
        label: '查看资料',
        state: parsed ? 'done' : 'todo',
      },
      {
        detail: indexReady ? '已准备好' : knowledgeIndexMeta(index).label,
        label: '准备问答内容',
        state:
          index?.indexStatus === 'INDEX_FAILED'
            ? 'error'
            : indexReady
              ? 'done'
              : parsed
                ? 'active'
                : 'todo',
      },
      {
        detail: published ? '已发布' : canPublish ? '可发布' : '未完成',
        label: '发布',
        state: published ? 'done' : canPublish ? 'active' : 'todo',
      },
    ]
  }

  const settled = isRecognitionSettled(rec)
  const confirmed = isRecognitionConfirmed(rec)
  const recFailed = Boolean(rec && rec.failed > 0)

  return [
    {
      detail: uploaded ? `${pageCount} 页` : '待上传',
      label: '上传资料',
      state: uploaded ? 'done' : 'active',
    },
    {
      detail: rec ? `已出结果 ${recognitionResolvedCount(rec)} / ${rec.total}` : '—',
      label: 'AI 识别',
      state: recFailed ? 'error' : !uploaded ? 'todo' : settled ? 'done' : 'active',
    },
    {
      detail: rec ? `已确认 ${rec.confirmed} / ${rec.total}` : '—',
      label: '核对内容',
      state: !uploaded
        ? 'todo'
        : confirmed
          ? 'done'
          : (rec?.reviewRequired ?? 0) > 0
            ? 'active'
            : recFailed
              ? 'todo'
              : 'active',
    },
    {
      detail: indexReady ? '已准备好' : knowledgeIndexMeta(index).label,
      label: '准备问答内容',
      state:
        index?.indexStatus === 'INDEX_FAILED'
          ? 'error'
          : indexReady
            ? 'done'
            : uploaded
              ? 'active'
              : 'todo',
    },
    {
      detail: published ? '已发布' : canPublish ? '可发布' : '未完成',
      label: '发布',
      state: published ? 'done' : canPublish ? 'active' : 'todo',
    },
  ]
}

export interface OverviewFact {
  key: string
  label: string
  value: string
  tone: 'default' | 'warning'
}

/** 0 不占指标位；页面总数只出现一次 */
export function buildOverviewFacts(
  pageCount: number,
  rec: KnowledgePageRecognitionSummary | null,
  isPageDriven: boolean
): OverviewFact[] {
  if (pageCount === 0) {
    return []
  }
  const facts: OverviewFact[] = [
    { key: 'pages', label: '资料页数', tone: 'default', value: `${pageCount} 页` },
  ]
  if (isPageDriven && rec) {
    if (rec.reviewRequired > 0) {
      facts.push({
        key: 'review',
        label: '待核对',
        tone: 'warning',
        value: `${rec.reviewRequired} 页`,
      })
    }
    if (rec.confirmed > 0) {
      facts.push({
        key: 'confirmed',
        label: '已确认',
        tone: 'default',
        value: `${rec.confirmed} 页`,
      })
    }
  }
  return facts
}

export type OverviewReason =
  | 'published'
  | 'upload'
  | 'failed'
  | 'processing'
  | 'review'
  | 'missing'
  | 'parse'
  | 'index'
  | 'publish'
  | 'other'

export interface OverviewNextStep {
  text: string
  action: string
  tab: string
  reason: OverviewReason
}

export interface OverviewNextStepInput {
  published: boolean
  canAskAi: boolean
  canPublish: boolean
  pageCount: number
  isPageDriven: boolean
  recognitionSummary: KnowledgePageRecognitionSummary | null
  parseStatus?: string | null
  index: KnowledgeVersionIndex | null
  canTest: boolean
  canRebuildIndex: boolean
  canOpenPublish: boolean
}

/** 概览只给当前最有用的一步，不把内容准备与问答可用性混为一谈 */
export function getOverviewNextStep(
  input: OverviewNextStepInput
): OverviewNextStep {
  const rec = input.recognitionSummary
  if (input.published && input.canAskAi) {
    return {
      action: input.canTest ? '测试问答' : '',
      reason: 'published',
      tab: 'test',
      text: input.canTest
        ? '资料已发布，可测试问答结果并核对引用页面。'
        : '资料已发布，可以用于问答。',
    }
  }
  if (input.published) {
    return {
      action: '',
      reason: 'other',
      tab: '',
      text: '资料已发布，但尚不能用于问答。请查看下方的发布与问答条件。',
    }
  }
  if (input.pageCount === 0 && input.isPageDriven) {
    return {
      action: '',
      reason: 'upload',
      tab: 'gallery',
      text: '还没有资料页面，请先补充页面图片后再识别。',
    }
  }
  if (input.isPageDriven && (rec?.failed ?? 0) > 0) {
    return {
      action: '处理失败页面',
      reason: 'failed',
      tab: 'recognition',
      text: '有页面识别失败，请重试后核对结果。',
    }
  }
  if (
    input.isPageDriven &&
    ((rec?.pending ?? 0) > 0 || (rec?.processing ?? 0) > 0)
  ) {
    return {
      action: '查看识别进度',
      reason: 'processing',
      tab: 'recognition',
      text: '系统正在识别页面；可稍后查看处理结果。',
    }
  }
  if (input.isPageDriven && (rec?.reviewRequired ?? 0) > 0) {
    return {
      action: '核对页面',
      reason: 'review',
      tab: 'recognition',
      text: '识别结果需要人工核对；确认后才能进入发布流程。',
    }
  }
  if (input.isPageDriven && (rec?.missingImage ?? 0) > 0) {
    return {
      action: '查看页面',
      reason: 'missing',
      tab: 'gallery',
      text: '部分页面缺少原图，请补充图片后再识别。',
    }
  }
  if (
    !input.isPageDriven &&
    input.parseStatus !== 'PARSED' &&
    input.parseStatus !== 'PARTIAL'
  ) {
    return {
      action: '查看资料',
      reason: 'parse',
      tab: 'gallery',
      text: '等待文件解析完成，再查看资料内容。',
    }
  }
  if (!isKnowledgeIndexReady(input.index)) {
    return {
      action: input.canRebuildIndex ? '更新问答内容' : '',
      reason: 'index',
      tab: 'index',
      text: input.canRebuildIndex
        ? input.index?.indexStatus === 'INDEX_FAILED'
          ? '问答内容更新失败，请重试后再发布。'
          : '问答内容尚未准备好，或资料有新修改。请更新后再发布。'
        : '问答内容尚未准备好，请联系有权限的管理员更新。',
    }
  }
  if (input.canPublish) {
    return {
      action: input.canOpenPublish ? '打开发布设置' : '',
      reason: 'publish',
      tab: 'publish',
      text: input.canOpenPublish
        ? '发布条件已满足，请确认发布。'
        : '发布条件已满足，请联系有发布权限的管理员完成发布。',
    }
  }
  return {
    action: '',
    reason: 'other',
    tab: '',
    text: '还有发布条件未满足，请查看下方的处理进度。',
  }
}

const REASON_PATTERNS: Partial<Record<OverviewReason, RegExp>> = {
  upload: /没有资料页面|上传.*页面|补充.*页面/,
  failed: /识别失败/,
  processing: /正在识别|尚未识别|识别中/,
  review: /待核对|尚未核对|没有完成识别确认|识别未确认/,
  missing: /缺少.*(?:原图|图片)|补充.*(?:原图|图片)/,
  parse: /解析.*(?:完成|失败)|文件读不出文字/,
  index: /问答内容.*(?:更新|准备)|索引/,
}

/** 下一步已经解释过的阻断原因不在展开区再列一次 */
export function remainingOverviewBlockers(
  blockers: readonly string[],
  reason: OverviewReason
): string[] {
  const pattern = REASON_PATTERNS[reason]
  return [...new Set(blockers.map((item) => item.trim()).filter(Boolean))].filter(
    (item) => !pattern?.test(item)
  )
}

/** 页面识别状态文案；待核对是需要人处理的唯一状态 */
export function pageRecognitionMeta(
  status: string | null | undefined
): StatusMeta {
  const map: Record<string, StatusMeta> = {
    PENDING: { label: '待识别', tone: 'secondary' },
    PROCESSING: { label: '识别中', tone: 'info' },
    REVIEW_REQUIRED: { label: '待核对', tone: 'warning' },
    CONFIRMED: { label: '已确认', tone: 'success' },
    FAILED: { label: '识别失败', tone: 'destructive-soft' },
  }
  return (status ? map[status] : null) ?? { label: '待识别', tone: 'secondary' }
}
