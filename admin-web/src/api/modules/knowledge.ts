/**
 * 知识中心接口（对应 backend `src/modules/knowledge`）。
 *
 * 三处约定不要改：
 * 1. `test-inspect` 的 `answer` 恒为 null —— 它是检索调试接口，不是问答接口，
 *    拿到 null 不代表失败；问答走 `/ai/knowledge-qa` 的 SSE。
 * 2. `batch-confirm` / `enable` 会返回成功与失败两段结果，调用方必须分开消费，
 *    不能只看 HTTP 200。
 * 3. 公开知识复用 C 端读取口径（visibility=PUBLIC + PUBLISHED），
 *    与独立「公开文库」不是同一实体，不要合并。
 */
import type { PageResult } from '@/types/api'
import { HttpRequestError } from '@/types/error'
import type {
  KnowledgeAlias,
  KnowledgeAliasInput,
  KnowledgeAliasQuery,
  KnowledgeCategory,
  KnowledgeCategoryInput,
  KnowledgeChunk,
  KnowledgeChunkEditInput,
  KnowledgeCrawlerSource,
  KnowledgeCrawlerSourceInput,
  KnowledgeDocument,
  KnowledgeDocumentDetail,
  KnowledgeDocumentInput,
  KnowledgeDocumentQuery,
  KnowledgeDocumentVersion,
  KnowledgeEvaluation,
  KnowledgeEvaluationInput,
  KnowledgeEvaluationQuery,
  KnowledgeBatchConfirmResult,
  KnowledgeExtractedTextResult,
  KnowledgeIndexRebuildResult,
  KnowledgePageListItem,
  KnowledgePageRecognition,
  KnowledgeParsingJob,
  KnowledgeParsingJobQuery,
  PageRecognitionResult,
  KnowledgeQaRequest,
  KnowledgeQaSseEvent,
  KnowledgeRankingRule,
  KnowledgeSearchLog,
  KnowledgeSearchLogQuery,
  KnowledgeSearchQuery,
  KnowledgeSearchResult,
  KnowledgeUsageMode,
  KnowledgeVersionIndex,
  KnowledgeVersionPagesResult,
  KnowledgeVersionTestInspectRequest,
  KnowledgeVersionTestInspectResult,
  KnowledgeVersionTestQaRequest,
  KnowledgeWorkspace,
  MutationMessageResponse,
  PublicLibraryDocumentDetail,
  PublicLibraryDocumentItem,
  PublicLibraryDocumentQuery,
  PublicLibraryPageDetail,
  PublicLibraryPageListItem,
  PublicLibraryTocResult,
  KnowledgeVersionSection,
} from '@/types/knowledge'
import { api, getHttpAccessToken, httpBaseURL } from '@/api/http/client'

const KNOWLEDGE_PREFIX = '/api/v1/platform/knowledge'
const AI_PREFIX = '/api/v1/ai'

function resourcePath(resource: string, id: string): string {
  return `${KNOWLEDGE_PREFIX}/${resource}/${encodeURIComponent(id)}`
}

function versionPath(versionId: string, suffix = ''): string {
  const base = `${KNOWLEDGE_PREFIX}/versions/${encodeURIComponent(versionId)}`
  return suffix ? `${base}/${suffix}` : base
}

/* ===== 分类 ===== */

export function fetchKnowledgeCategories(
  signal?: AbortSignal
): Promise<{ items: KnowledgeCategory[] }> {
  return api.get<{ items: KnowledgeCategory[] }>(
    `${KNOWLEDGE_PREFIX}/categories`,
    { signal }
  )
}

export function createKnowledgeCategory(
  input: KnowledgeCategoryInput
): Promise<{ category: KnowledgeCategory }> {
  return api.post<{ category: KnowledgeCategory }>(
    `${KNOWLEDGE_PREFIX}/categories`,
    input
  )
}

export function updateKnowledgeCategory(
  id: string,
  input: Partial<KnowledgeCategoryInput>
): Promise<{ category: KnowledgeCategory }> {
  return api.patch<{ category: KnowledgeCategory }>(
    resourcePath('categories', id),
    input
  )
}

export function deleteKnowledgeCategory(
  id: string
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(resourcePath('categories', id))
}

/* ===== 文档 ===== */

export function fetchKnowledgeDocuments(
  query: KnowledgeDocumentQuery,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeDocument>> {
  return api.get<PageResult<KnowledgeDocument>>(
    `${KNOWLEDGE_PREFIX}/documents`,
    { params: query, signal }
  )
}

export function fetchKnowledgeDocumentDetail(
  id: string,
  signal?: AbortSignal
): Promise<KnowledgeDocumentDetail> {
  return api.get<KnowledgeDocumentDetail>(resourcePath('documents', id), {
    signal,
  })
}

export function fetchKnowledgeWorkspace(
  id: string,
  signal?: AbortSignal
): Promise<KnowledgeWorkspace> {
  return api.get<KnowledgeWorkspace>(
    `${KNOWLEDGE_PREFIX}/documents/${encodeURIComponent(id)}/workspace`,
    { signal }
  )
}

export function createKnowledgeDocument(
  input: KnowledgeDocumentInput
): Promise<{ document: KnowledgeDocument; version: KnowledgeDocumentVersion }> {
  return api.post(`${KNOWLEDGE_PREFIX}/documents`, input)
}

export interface KnowledgeWithFileInput extends KnowledgeDocumentInput {
  originalFileId: string
  searchSourceFileId?: string | null
}

export interface KnowledgeWithFileResult {
  document: { id: string; title: string; docType: string }
  version: { id: string; versionNo: number }
  documentId: string
  versionId: string
  versionStatus: KnowledgeDocumentVersion['status']
  currentVersionId: string | null
  file: { id: string; name: string } | null
  parsing: { jobId: string; status: 'QUEUED' } | null
}

export function createKnowledgeWithFile(
  input: KnowledgeWithFileInput
): Promise<KnowledgeWithFileResult> {
  return api.post<KnowledgeWithFileResult>(
    `${KNOWLEDGE_PREFIX}/documents/create-with-file`,
    input
  )
}

export function updateKnowledgeDocument(
  id: string,
  input: Partial<KnowledgeDocumentInput>
): Promise<{ document: KnowledgeDocument }> {
  return api.patch<{ document: KnowledgeDocument }>(
    resourcePath('documents', id),
    input
  )
}

export function deleteKnowledgeDocument(
  id: string
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(resourcePath('documents', id))
}

/* ===== 版本 ===== */

export function updateVersionUsageMode(
  versionId: string,
  usageMode: KnowledgeUsageMode
): Promise<{ version: KnowledgeDocumentVersion }> {
  return api.patch<{ version: KnowledgeDocumentVersion }>(
    versionPath(versionId, 'usage-mode'),
    { usageMode }
  )
}

export function startKnowledgeParse(
  versionId: string
): Promise<MutationMessageResponse & { jobId: string }> {
  return api.post<MutationMessageResponse & { jobId: string }>(
    versionPath(versionId, 'parse')
  )
}

export function restartKnowledgeParse(
  versionId: string
): Promise<MutationMessageResponse & { jobId: string }> {
  return api.post<MutationMessageResponse & { jobId: string }>(
    versionPath(versionId, 'reparse')
  )
}

export function rebuildKnowledgeChunks(
  versionId: string
): Promise<MutationMessageResponse & { jobId: string }> {
  return api.post<MutationMessageResponse & { jobId: string }>(
    versionPath(versionId, 'chunks/rebuild')
  )
}

export function approveKnowledgeVersion(
  versionId: string,
  approvalNote?: string
): Promise<{ version: KnowledgeDocumentVersion }> {
  return api.post<{ version: KnowledgeDocumentVersion }>(
    versionPath(versionId, 'approve'),
    { approvalNote }
  )
}

export function publishKnowledgeVersion(
  versionId: string
): Promise<{ version: KnowledgeDocumentVersion }> {
  return api.post<{ version: KnowledgeDocumentVersion }>(
    versionPath(versionId, 'publish'),
    {}
  )
}

export function disableKnowledgeVersion(
  versionId: string
): Promise<{ version: KnowledgeDocumentVersion }> {
  return api.post<{ version: KnowledgeDocumentVersion }>(
    versionPath(versionId, 'disable'),
    {}
  )
}

export function enableKnowledgeVersion(versionId: string): Promise<{
  message: string
  version: KnowledgeDocumentVersion
  warnings: string[]
}> {
  return api.post(versionPath(versionId, 'enable'), {})
}

export function rollbackKnowledgeVersion(
  documentId: string,
  versionId: string
): Promise<{ version: KnowledgeDocumentVersion }> {
  return api.post<{ version: KnowledgeDocumentVersion }>(
    `${KNOWLEDGE_PREFIX}/documents/${encodeURIComponent(documentId)}/rollback-to/${encodeURIComponent(versionId)}`
  )
}

export function cloneKnowledgeVersionAsDraft(
  versionId: string,
  input: { title?: string; changeNote?: string } = {}
): Promise<{
  message: string
  versionId: string
  version: KnowledgeDocumentVersion
  inherited: {
    pageCount: number
    recognitionConfirmedCount: number
    sectionCount: number
    tocItemCount: number
    pageMappingCount: number
    assetCount: number
  }
}> {
  return api.post(versionPath(versionId, 'clone-as-draft'), input)
}

export function deleteKnowledgeDocumentVersion(
  versionId: string
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(versionPath(versionId))
}

/* ===== 页面 / 分块 / 索引 ===== */

export function fetchVersionPages(
  versionId: string,
  page: number,
  pageSize: number,
  signal?: AbortSignal
): Promise<KnowledgeVersionPagesResult> {
  return api.get<KnowledgeVersionPagesResult>(versionPath(versionId, 'pages'), {
    params: { page, pageSize },
    signal,
  })
}

/** 无页面文档（如 DOCX 不分页）的机器提取文本阅读视图 */
export function fetchVersionExtractedText(
  versionId: string,
  signal?: AbortSignal
): Promise<KnowledgeExtractedTextResult> {
  return api.get<KnowledgeExtractedTextResult>(
    versionPath(versionId, 'extracted-text'),
    { signal }
  )
}

export function fetchVersionIndex(
  versionId: string,
  signal?: AbortSignal
): Promise<KnowledgeVersionIndex> {
  return api.get<KnowledgeVersionIndex>(versionPath(versionId, 'index'), {
    signal,
  })
}

export function rebuildVersionIndex(
  versionId: string
): Promise<KnowledgeIndexRebuildResult> {
  return api.post<KnowledgeIndexRebuildResult>(
    versionPath(versionId, 'index/rebuild')
  )
}

/** 已发布版本的维护式重建（常规 rebuild 只允许草稿 / 已审核版本） */
export function rebuildVersionIndexMaintenance(
  versionId: string
): Promise<KnowledgeIndexRebuildResult> {
  return api.post<KnowledgeIndexRebuildResult>(
    versionPath(versionId, 'index/maintenance-rebuild')
  )
}

export function fetchVersionChunks(
  versionId: string,
  page: number,
  pageSize: number,
  contentType?: string,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeChunk>> {
  return api.get<PageResult<KnowledgeChunk>>(versionPath(versionId, 'chunks'), {
    params: { page, pageSize, ...(contentType ? { contentType } : {}) },
    signal,
  })
}

export function updateKnowledgeChunk(
  chunkId: string,
  input: KnowledgeChunkEditInput
): Promise<{ chunk: KnowledgeChunk }> {
  return api.patch<{ chunk: KnowledgeChunk }>(
    `${KNOWLEDGE_PREFIX}/chunks/${encodeURIComponent(chunkId)}`,
    input
  )
}

export function splitKnowledgeChunk(
  chunkId: string,
  at: number,
  heading?: string
): Promise<MutationMessageResponse> {
  return api.post<MutationMessageResponse>(
    `${KNOWLEDGE_PREFIX}/chunks/${encodeURIComponent(chunkId)}/split`,
    { at, heading }
  )
}

export function mergeKnowledgeChunk(
  chunkId: string,
  intoChunkId: string
): Promise<{ chunk: KnowledgeChunk }> {
  return api.post<{ chunk: KnowledgeChunk }>(
    `${KNOWLEDGE_PREFIX}/chunks/${encodeURIComponent(chunkId)}/merge`,
    { intoChunkId }
  )
}

/* ===== 检索 / 调试 / 评测 ===== */

export function searchKnowledge(
  query: KnowledgeSearchQuery,
  signal?: AbortSignal
): Promise<KnowledgeSearchResult> {
  return api.get<KnowledgeSearchResult>(`${KNOWLEDGE_PREFIX}/search`, {
    params: query,
    signal,
  })
}

export function inspectKnowledgeVersionTest(
  versionId: string,
  body: KnowledgeVersionTestInspectRequest,
  signal?: AbortSignal
): Promise<KnowledgeVersionTestInspectResult> {
  return api.post<KnowledgeVersionTestInspectResult>(
    versionPath(versionId, 'test-inspect'),
    body,
    { signal }
  )
}

export function createKnowledgeEvaluation(
  input: KnowledgeEvaluationInput
): Promise<{ evaluation: KnowledgeEvaluation }> {
  return api.post<{ evaluation: KnowledgeEvaluation }>(
    `${KNOWLEDGE_PREFIX}/evaluations`,
    input
  )
}

export function fetchKnowledgeEvaluations(
  query: KnowledgeEvaluationQuery,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeEvaluation>> {
  return api.get<PageResult<KnowledgeEvaluation>>(
    `${KNOWLEDGE_PREFIX}/evaluations`,
    { params: query, signal }
  )
}

export function judgeKnowledgeEvaluation(
  id: string,
  input: { judgement: 'APPROVED' | 'REJECTED' | 'PARTIAL'; note?: string }
): Promise<{ evaluation: KnowledgeEvaluation }> {
  return api.post<{ evaluation: KnowledgeEvaluation }>(
    `${KNOWLEDGE_PREFIX}/evaluations/${encodeURIComponent(id)}/judge`,
    input
  )
}

/* ===== 排序规则 ===== */

export function fetchKnowledgeRankingRules(
  signal?: AbortSignal
): Promise<{ items: KnowledgeRankingRule[] }> {
  return api.get<{ items: KnowledgeRankingRule[] }>(
    `${KNOWLEDGE_PREFIX}/ranking-rules`,
    { signal }
  )
}

export function updateKnowledgeRankingRule(
  key: string,
  input: { weight?: number; enabled?: boolean; description?: string }
): Promise<{ rule: KnowledgeRankingRule }> {
  return api.patch<{ rule: KnowledgeRankingRule }>(
    `${KNOWLEDGE_PREFIX}/ranking-rules/${encodeURIComponent(key)}`,
    input
  )
}

/* ===== 别名 ===== */

export function fetchKnowledgeAliases(
  query: KnowledgeAliasQuery,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeAlias>> {
  return api.get<PageResult<KnowledgeAlias>>(`${KNOWLEDGE_PREFIX}/aliases`, {
    params: query,
    signal,
  })
}

export function createKnowledgeAlias(
  input: KnowledgeAliasInput
): Promise<{ alias: KnowledgeAlias }> {
  return api.post<{ alias: KnowledgeAlias }>(
    `${KNOWLEDGE_PREFIX}/aliases`,
    input
  )
}

export function updateKnowledgeAlias(
  id: string,
  input: Partial<KnowledgeAliasInput>
): Promise<{ alias: KnowledgeAlias }> {
  return api.patch<{ alias: KnowledgeAlias }>(
    resourcePath('aliases', id),
    input
  )
}

export function deleteKnowledgeAlias(
  id: string
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(resourcePath('aliases', id))
}

/* ===== 采集源 ===== */

export function fetchKnowledgeCrawlerSources(
  query: { enabled?: boolean },
  signal?: AbortSignal
): Promise<{ items: KnowledgeCrawlerSource[] }> {
  return api.get<{ items: KnowledgeCrawlerSource[] }>(
    `${KNOWLEDGE_PREFIX}/crawler-sources`,
    { params: query, signal }
  )
}

export function createKnowledgeCrawlerSource(
  input: KnowledgeCrawlerSourceInput
): Promise<{ source: KnowledgeCrawlerSource }> {
  return api.post<{ source: KnowledgeCrawlerSource }>(
    `${KNOWLEDGE_PREFIX}/crawler-sources`,
    input
  )
}

export function updateKnowledgeCrawlerSource(
  id: string,
  input: Partial<KnowledgeCrawlerSourceInput>
): Promise<{ source: KnowledgeCrawlerSource }> {
  return api.patch<{ source: KnowledgeCrawlerSource }>(
    `${KNOWLEDGE_PREFIX}/crawler-sources/${encodeURIComponent(id)}`,
    input
  )
}

export function deleteKnowledgeCrawlerSource(
  id: string
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(
    `${KNOWLEDGE_PREFIX}/crawler-sources/${encodeURIComponent(id)}`
  )
}

export function runKnowledgeCrawlerSource(id: string): Promise<{
  sourceName: string
  ingested: boolean
  fileId: string
  message: string
}> {
  return api.post(
    `${KNOWLEDGE_PREFIX}/crawler-sources/${encodeURIComponent(id)}/run`
  )
}

/* ===== 解析任务 / 检索日志 ===== */

export function fetchKnowledgeParsingJobs(
  query: KnowledgeParsingJobQuery,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeParsingJob>> {
  return api.get<PageResult<KnowledgeParsingJob>>(
    `${KNOWLEDGE_PREFIX}/parsing-jobs`,
    { params: query, signal }
  )
}

export function fetchKnowledgeSearchLogs(
  query: KnowledgeSearchLogQuery,
  signal?: AbortSignal
): Promise<PageResult<KnowledgeSearchLog>> {
  return api.get<PageResult<KnowledgeSearchLog>>(
    `${KNOWLEDGE_PREFIX}/search-logs`,
    { params: query, signal }
  )
}

/* ===== 公开知识（兼容，只读） ===== */

export function fetchPublicLibraryDocuments(
  query: PublicLibraryDocumentQuery,
  signal?: AbortSignal
): Promise<{
  items: PublicLibraryDocumentItem[]
  total: number
  page: number
  pageSize: number
}> {
  return api.get(`${KNOWLEDGE_PREFIX}/public/documents`, {
    params: query,
    signal,
  })
}

export function fetchPublicLibraryDocumentDetail(
  documentId: string,
  signal?: AbortSignal
): Promise<PublicLibraryDocumentDetail> {
  return api.get<PublicLibraryDocumentDetail>(
    `${KNOWLEDGE_PREFIX}/public/documents/${encodeURIComponent(documentId)}`,
    { signal }
  )
}

export function fetchPublicLibraryDocumentSections(
  documentId: string,
  signal?: AbortSignal
): Promise<{ sections: KnowledgeVersionSection[] }> {
  return api.get(
    `${KNOWLEDGE_PREFIX}/public/documents/${encodeURIComponent(documentId)}/sections`,
    { signal }
  )
}

export function fetchPublicLibraryDocumentPages(
  documentId: string,
  page: number,
  pageSize: number,
  signal?: AbortSignal
): Promise<{ items: PublicLibraryPageListItem[]; total: number }> {
  return api.get(
    `${KNOWLEDGE_PREFIX}/public/documents/${encodeURIComponent(documentId)}/pages`,
    { params: { page, pageSize }, signal }
  )
}

export function fetchPublicLibraryDocumentToc(
  documentId: string,
  signal?: AbortSignal
): Promise<PublicLibraryTocResult> {
  return api.get<PublicLibraryTocResult>(
    `${KNOWLEDGE_PREFIX}/public/documents/${encodeURIComponent(documentId)}/toc`,
    { signal }
  )
}

export function fetchPublicLibraryDocumentPage(
  documentId: string,
  physicalPageNumber: number,
  signal?: AbortSignal
): Promise<{ page: PublicLibraryPageDetail }> {
  return api.get<{ page: PublicLibraryPageDetail }>(
    `${KNOWLEDGE_PREFIX}/public/documents/${encodeURIComponent(documentId)}/pages/${physicalPageNumber}`,
    { signal }
  )
}

/* ===== 知识问答（SSE） ===== */

const QA_URL = `${AI_PREFIX}/knowledge-qa`
const KNOWN_QA_EVENTS = new Set([
  'message',
  'progress',
  'delta',
  'sources',
  'done',
  'stopped',
  'error',
])
const TERMINAL_QA_EVENTS = new Set(['done', 'stopped', 'error'])

export interface KnowledgeQaStreamOptions {
  signal?: AbortSignal
  onEvent: (event: KnowledgeQaSseEvent) => void
}

function joinApiUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * 知识检索问答（SSE 流式）：后端先做真实检索，再流式返回回答。
 * 403/400 等非 200 统一抛 `HttpRequestError`，调用方照常展示错误文案。
 */
async function streamQa(
  path: string,
  body: unknown,
  options: KnowledgeQaStreamOptions
): Promise<void> {
  const token = getHttpAccessToken()
  const response = await fetch(joinApiUrl(httpBaseURL, path), {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
      'X-Client-Type': 'B_ADMIN',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  })

  if (!response.ok) {
    let message = `知识问答请求失败（HTTP ${response.status}）`
    try {
      const payload = (await response.json()) as {
        error?: { message?: string }
      }
      message = payload.error?.message ?? message
    } catch {
      // 非 JSON 错误体只保留状态码
    }
    throw new HttpRequestError(message, { status: response.status })
  }
  if (!response.body) {
    throw new HttpRequestError('当前浏览器不支持流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      buffer += decoder.decode(value, { stream: true })
      let separator = buffer.indexOf('\n\n')
      while (separator !== -1) {
        const frameText = buffer.slice(0, separator)
        buffer = buffer.slice(separator + 2)
        separator = buffer.indexOf('\n\n')
        const event = parseQaFrame(frameText)
        if (!event) {
          continue
        }
        options.onEvent(event)
        if (TERMINAL_QA_EVENTS.has(event.type)) {
          await reader.cancel().catch(() => {})
          return
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // cancel 后锁已释放
    }
  }
}

export async function postKnowledgeQa(
  body: KnowledgeQaRequest,
  options: KnowledgeQaStreamOptions
): Promise<void> {
  await streamQa(QA_URL, body, options)
}

function parseQaFrame(frameText: string): KnowledgeQaSseEvent | null {
  let event = ''
  const dataLines: string[] = []
  for (const line of frameText.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trimStart())
    }
  }
  if (dataLines.length === 0 || !KNOWN_QA_EVENTS.has(event)) {
    return null
  }
  try {
    return {
      data: JSON.parse(dataLines.join('\n')),
      type: event,
    } as KnowledgeQaSseEvent
  } catch {
    return null
  }
}

/* ===== 页面识别核对 ===== */

export function fetchKnowledgePageRecognition(
  pageId: string,
  signal?: AbortSignal
): Promise<KnowledgePageRecognition> {
  return api.get<KnowledgePageRecognition>(
    `${KNOWLEDGE_PREFIX}/pages/${encodeURIComponent(pageId)}/recognition`,
    { signal }
  )
}

/** 触发单页识别；reRecognize=true 走 re-recognize，结果进入待确认，不覆盖已发布数据 */
export function recognizeKnowledgePage(
  pageId: string,
  reRecognize = false
): Promise<{ jobId?: string; message?: string }> {
  const action = reRecognize ? 're-recognize' : 'recognize'
  return api.post(
    `${KNOWLEDGE_PREFIX}/pages/${encodeURIComponent(pageId)}/${action}`
  )
}

export interface SavePageRecognitionDraftInput {
  pageLabel?: string | null
  pageTitle?: string | null
  parsedText?: string | null
  /** 结构化草稿：随文字一起保存，后端按 v2 证据规则校验后才落库 */
  structuredData?: PageRecognitionResult
}

export function saveKnowledgePageRecognitionDraft(
  pageId: string,
  input: SavePageRecognitionDraftInput
): Promise<{
  page: KnowledgePageListItem
  recognition?: KnowledgePageRecognition
}> {
  return api.put(
    `${KNOWLEDGE_PREFIX}/pages/${encodeURIComponent(pageId)}/recognition-draft`,
    input
  )
}

export function confirmKnowledgePageRecognition(
  pageId: string
): Promise<{ message: string; page: KnowledgePageListItem }> {
  return api.post(
    `${KNOWLEDGE_PREFIX}/pages/${encodeURIComponent(pageId)}/confirm-recognition`,
    {}
  )
}

/** 批量确认：后端逐页独立确认，返回 success / failed / skipped 三段，必须分开消费 */
export function batchConfirmVersionPages(
  versionId: string,
  input: { pageIds?: string[]; confirmSafeOnly?: boolean } = {}
): Promise<KnowledgeBatchConfirmResult> {
  return api.post<KnowledgeBatchConfirmResult>(
    versionPath(versionId, 'pages/batch-confirm'),
    input
  )
}

export function updateVersionPage(
  versionId: string,
  physicalPageNumber: number,
  input: {
    pageLabel?: string | null
    pageTitle?: string | null
    pageNumber?: number
    parsedText?: string | null
  }
): Promise<{ page: KnowledgePageListItem }> {
  return api.patch<{ page: KnowledgePageListItem }>(
    `${versionPath(versionId, 'pages')}/${physicalPageNumber}`,
    input
  )
}

export function deleteVersionPage(
  versionId: string,
  physicalPageNumber: number
): Promise<MutationMessageResponse> {
  return api.delete<MutationMessageResponse>(
    `${versionPath(versionId, 'pages')}/${physicalPageNumber}`
  )
}

/* ===== 无标题页批量补标题 ===== */

export interface PageTitleSuggestion {
  title: string
  systemName: string | null
  source: 'PAGE_TEXT' | 'SYSTEM_MATCH'
  confidence: 'HIGH' | 'MEDIUM' | 'LOW'
  reason: string
}

export interface MissingTitlePage {
  pageId: string
  documentId: string
  documentTitle: string
  versionId: string
  physicalPageNumber: number
  pageLabel: string | null
  constructionCodes: string[]
  specClass: string | null
  applicationPart: 'WALL' | 'ROOF' | null
  parsedTitle: string | null
  suggestions: PageTitleSuggestion[]
  defaultTitle: string
}

/**
 * 只列「当前发布版本 + 已有确认数据 + 没有页标题」的页。
 * 参考页顶部显示的体系名完全来自 page_title，缺了就只剩构造编号。
 */
export function fetchPagesMissingTitle(
  signal?: AbortSignal
): Promise<{ items: MissingTitlePage[]; total: number }> {
  return api.get<{ items: MissingTitlePage[]; total: number }>(
    `${KNOWLEDGE_PREFIX}/pages/missing-title`,
    { signal }
  )
}

/** 只写展示标题与确认数据里的体系名，不动任何热工数值；同时回填历史消息里的参考页标题 */
export function fillPageTitles(items: Array<{
  pageId: string
  title: string
  systemName?: string | null
}>): Promise<{
  updated: number
  items: Array<{
    pageId: string
    title: string
    systemName: string | null
    affectedMessages: number
  }>
  skipped: Array<{ pageId: string; reason: string }>
}> {
  return api.post(`${KNOWLEDGE_PREFIX}/pages/fill-titles`, { items })
}


/* ===== 更换文件 ===== */

export function replaceKnowledgeDocumentFile(
  documentId: string,
  input: {
    originalFileId: string
    searchSourceFileId?: string | null
    changeNote?: string
  }
): Promise<KnowledgeWithFileResult> {
  return api.post<KnowledgeWithFileResult>(
    `${KNOWLEDGE_PREFIX}/documents/${encodeURIComponent(documentId)}/replace-file`,
    input
  )
}

/* ===== 版本内问答测试（SSE） ===== */

/** 只检索当前版本（允许草稿），用于发布前验证引用与命中 */
export async function postKnowledgeVersionTestQa(
  versionId: string,
  body: KnowledgeVersionTestQaRequest,
  options: KnowledgeQaStreamOptions
): Promise<void> {
  await streamQa(
    `${KNOWLEDGE_PREFIX}/versions/${encodeURIComponent(versionId)}/test-qa`,
    body,
    options
  )
}


