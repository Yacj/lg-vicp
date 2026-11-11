/**
 * 网站采集接口。
 *
 * 前缀与旧 B 端一致：`/api/v1/platform/collection`，网站采集在 `/site/*` 下。
 * 注意后端还有一套 `sources/skills/records`（文档采集入库），语义不同，不要混用。
 */
import type { PageResult } from '@/types/api'
import type {
  RunEnabledSiteTasksResult,
  SiteOverviewStats,
  SiteRecord,
  SiteRecordDetail,
  SiteRecordQuery,
  SiteRun,
  SiteTask,
  SiteTaskDetail,
  SiteTaskInput,
  SiteTaskListItem,
  SiteStatsGranularity,
  SiteTaskQuery,
} from '@/types/collection'
import { api } from '@/api/http/client'

const COLLECTION_PREFIX = '/api/v1/platform/collection'
const SITE_PREFIX = `${COLLECTION_PREFIX}/site`

export function fetchSiteTasks(
  query: SiteTaskQuery,
  signal?: AbortSignal
): Promise<PageResult<SiteTaskListItem>> {
  return api.get<PageResult<SiteTaskListItem>>(`${SITE_PREFIX}/tasks`, {
    params: query,
    signal,
  })
}

export function fetchSiteTask(
  id: string,
  signal?: AbortSignal
): Promise<SiteTaskDetail> {
  return api.get<SiteTaskDetail>(
    `${SITE_PREFIX}/tasks/${encodeURIComponent(id)}`,
    { signal }
  )
}

export function createSiteTask(input: SiteTaskInput): Promise<SiteTask> {
  return api.post<SiteTask>(`${SITE_PREFIX}/tasks`, input)
}

export function updateSiteTask(
  id: string,
  input: Partial<SiteTaskInput>
): Promise<SiteTask> {
  return api.put<SiteTask>(
    `${SITE_PREFIX}/tasks/${encodeURIComponent(id)}`,
    input
  )
}

/** 删除数据源：连带删除其采集记录、运行与任务，不可恢复 */
export function deleteSiteTask(
  id: string
): Promise<{ deleted: boolean; records: number }> {
  return api.delete<{ deleted: boolean; records: number }>(
    `${SITE_PREFIX}/tasks/${encodeURIComponent(id)}`
  )
}

/** 执行单个数据源：后端有 inflight 保护，重复触发返回 409 COLLECTION_INFLIGHT */
export function runSiteTask(
  id: string
): Promise<{ taskId: string; runId: string; run: SiteRun }> {
  return api.post<{ taskId: string; runId: string; run: SiteRun }>(
    `${SITE_PREFIX}/tasks/${encodeURIComponent(id)}/run`
  )
}

/**
 * 立即抓取：对全部启用数据源各触发一次。
 * 停用 / 进行中 / 非创建人的任务进入 `skipped`，不整体失败。
 */
export function runEnabledSiteTasks(): Promise<RunEnabledSiteTasksResult> {
  return api.post<RunEnabledSiteTasksResult>(`${SITE_PREFIX}/tasks/run-enabled`)
}

export function fetchSiteRecords(
  query: SiteRecordQuery,
  signal?: AbortSignal
): Promise<PageResult<SiteRecord>> {
  return api.get<PageResult<SiteRecord>>(`${SITE_PREFIX}/records`, {
    params: query,
    signal,
  })
}

export function fetchSiteRecord(
  id: string,
  signal?: AbortSignal
): Promise<SiteRecordDetail> {
  return api.get<SiteRecordDetail>(
    `${SITE_PREFIX}/records/${encodeURIComponent(id)}`,
    { signal }
  )
}

/** 删除单条采集记录：只删记录本身，不影响数据源与历史运行 */
export function deleteSiteRecord(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${SITE_PREFIX}/records/${encodeURIComponent(id)}`
  )
}

/** 审核（通过 / 驳回）：单条走数组长度 1，与批量同一入口 */
export function reviewSiteRecords(
  ids: string[],
  status: 'REVIEWED' | 'REJECTED'
): Promise<{ updated: number; ids: string[] }> {
  return api.post<{ updated: number; ids: string[] }>(
    `${SITE_PREFIX}/records/batch-review`,
    { ids, status }
  )
}

export function deleteSiteRecords(ids: string[]): Promise<{ deleted: number }> {
  return api.post<{ deleted: number }>(`${SITE_PREFIX}/records/batch-delete`, {
    ids,
  })
}

/** 采集看板：按粒度汇总全源采集量（只读） */
export function fetchSiteOverviewStats(
  input: { granularity: SiteStatsGranularity; limit?: number },
  signal?: AbortSignal
): Promise<SiteOverviewStats> {
  return api.get<SiteOverviewStats>(`${SITE_PREFIX}/stats/overview`, {
    params: { granularity: input.granularity, limit: input.limit },
    signal,
  })
}
