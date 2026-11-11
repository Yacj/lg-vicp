/**
 * 网站采集（`/collection/site`）契约。
 *
 * 对应后端 `backend/src/modules/collection/site/`：
 * - 数据源 = `collection_sources`（`kind='SITE'`），name 是标题、sourceUrl 是栏目地址、
 *   skillMarkdown 是 skills 原文（后端 `parseCollectionSkill` 确定性解析关键词，不执行代码）；
 * - 采集结果 = `collection_records`；一次运行 = `collection_runs`。
 *
 * 标 `待后端` 的字段属于本次新增契约（见 docs/migration-plan.md 13.8），
 * 后端未实现前会返回 undefined，读取侧一律按可选值兜底，不做假数据。
 */
import type { PageQuery, PageResult } from '@/types/api'

/** 采集频率（待后端：`collection_sources.frequency`） */
export const siteCollectionFrequencies = ['DAILY', 'WEEKLY', 'MANUAL'] as const
export type SiteCollectionFrequency = (typeof siteCollectionFrequencies)[number]

export const siteTaskStatuses = [
  'PENDING',
  'RUNNING',
  'WAITING_CONFIRM',
  'COMPLETED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const
export type SiteTaskStatus = (typeof siteTaskStatuses)[number]

export const siteRunStatuses = [
  'RUNNING',
  'COMPLETED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const
export type SiteRunStatus = (typeof siteRunStatuses)[number]

export const siteReviewStatuses = [
  'UNREVIEWED',
  'REVIEWED',
  'REJECTED',
] as const
export type SiteReviewStatus = (typeof siteReviewStatuses)[number]

export const siteVisibilities = ['PRIVATE', 'B_ADMIN', 'AUTHENTICATED'] as const
export type SiteVisibility = (typeof siteVisibilities)[number]

/** 抓取限额：后端有默认值与上下限，前端只在需要时透传 */
export interface SiteTaskLimits {
  maxPages?: number
  maxDepth?: number
  maxBytesPerPage?: number
  maxTotalBytes?: number
  maxDurationMs?: number
  minIntervalMs?: number
}

export interface SiteTask {
  id: string
  /** 数据源标题 */
  name: string
  /** 起始/栏目地址 */
  sourceUrl: string
  remark: string | null
  /** skills 原文（受控 Markdown） */
  skillMarkdown: string
  enabled: boolean
  /** 待后端：未返回时按「仅手动」处理 */
  frequency?: SiteCollectionFrequency | null
  /** 待后端：下次自动采集时间，仅手动为空 */
  nextRunAt?: string | null
  aiQueryEnabled: boolean
  /** 是否用模型生成摘要与关键词命中信息；默认关闭 */
  aiSummaryEnabled: boolean
  visibility: SiteVisibility
  limits: SiteTaskLimits
  createdById: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
  lastCollectedAt: string | null
  lastRunAt: string | null
}

export interface SiteTaskListItem extends SiteTask {
  latestTaskId: string | null
  latestTaskStatus: SiteTaskStatus | null
  latestRun: SiteRun | null
  startedAt: string | null
  finishedAt: string | null
  recordTotal: number
}

/** 后端解析 skills 的结果，只用于展示与提醒 */
export interface SiteSkillSummary {
  keywords: string[]
  includePatterns: string[]
  ignorePatterns: string[]
  fields: string[]
  /** 分页模板，含 {page}；为空表示不翻页 */
  paginationTemplate?: string | null
  /** 共抓多少页（含第 1 页） */
  maxListPages?: number
  /** 正文容器提示 */
  contentHint?: string | null
  warnings: string[]
}

export interface SiteRun {
  id: string
  taskId: string | null
  sourceId: string | null
  status: SiteRunStatus
  currentUrl: string | null
  discoveredCount: number
  processedCount: number
  successCount: number
  failedCount: number
  duplicateCount: number
  errorMessage: string | null
  cancelRequestedAt: string | null
  retryOfRunId: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface SiteTaskDetail {
  task: SiteTask
  latestRun: SiteRun | null
  runs: SiteRun[]
  history: Array<{
    id: string
    status: SiteTaskStatus
    startedAt: string | null
    finishedAt: string | null
    errorMessage: string | null
    resultMeta: Record<string, unknown> | null
  }>
  recordTotal: number
  skill: SiteSkillSummary
}

export interface SiteTaskInput {
  name: string
  sourceUrl: string
  skillMarkdown: string
  remark?: string | null
  enabled?: boolean
  frequency?: SiteCollectionFrequency
  /** 是否用模型生成摘要与关键词命中信息 */
  aiSummaryEnabled?: boolean
  limits?: SiteTaskLimits
}

export interface SiteTaskQuery extends PageQuery {
  keyword?: string
  status?: SiteTaskStatus
}

export interface SiteRecord {
  id: string
  taskId: string | null
  runId: string | null
  title: string
  url: string
  publishedAt: string | null
  collectedAt: string
  summary: string | null
  contentHash: string | null
  version: number
  runStatus: 'SUCCESS' | 'FAILED'
  failureReason: string | null
  reviewStatus: SiteReviewStatus
  visibility: SiteVisibility
  httpStatus: number | null
  /** 待后端：列表补返命中关键词，卡片标签需要 */
  keywords?: string[]
  /** 待后端：列表补返数据源名称，避免内存反查 */
  taskName?: string | null
}

/** AI 摘要：数据源开启 aiSummaryEnabled 且模型调用成功时才有 */
export interface SiteRecordAiSummary {
  summary: string
  /** 从正文里按关键词抽到的信息点 */
  findings: Array<{ keyword: string; value: string }>
  model: string | null
}

export interface SiteRecordDetail extends SiteRecord {
  contentText: string | null
  keywords: string[]
  rawData: Record<string, unknown> | null
  aiSummary?: SiteRecordAiSummary | null
  sourceType: 'COLLECTED_WEB'
  reviewed: boolean
}

/** `from` / `to` 作用在采集时间 `collectedAt`，不是发布时间 */
export interface SiteRecordQuery extends PageQuery {
  sourceId?: string
  runId?: string
  keyword?: string
  runStatus?: 'SUCCESS' | 'FAILED'
  from?: string
  to?: string
}

export type SiteRecordPage = PageResult<SiteRecord>

/** 批量触发结果：逐条上报，不整体失败 */
export interface RunEnabledSiteTasksResult {
  queued: Array<{ taskId: string; name: string; runId: string }>
  skipped: Array<{
    taskId: string
    name: string
    reason: 'DISABLED' | 'INFLIGHT' | 'NOT_OWNER'
  }>
}

/** 看板时间粒度：按日 / 按月 / 按年 */
export type SiteStatsGranularity = 'day' | 'month' | 'year'

/** 某个时间桶里某个数据源的采集条数 */
export interface SiteStatsCell {
  bucket: string
  success: number
  failed: number
}

export interface SiteStatsSourceRow {
  sourceId: string
  name: string
  total: number
  success: number
  failed: number
  /** 与 buckets 一一对应，供堆叠图与明细表共用 */
  cells: SiteStatsCell[]
}

/** 采集看板：数据源 × 时间桶 的交叉汇总 */
export interface SiteOverviewStats {
  granularity: SiteStatsGranularity
  limit: number
  /** 窗口起止（上海时区日期，含端点） */
  range: { from: string; to: string }
  /** 时间桶 key，从旧到新 */
  buckets: string[]
  totals: { records: number; success: number; failed: number; runs: number }
  /** 每个桶的全源合计 */
  daily: SiteStatsCell[]
  /** 按数据源拆分，按总条数降序 */
  bySource: SiteStatsSourceRow[]
}
