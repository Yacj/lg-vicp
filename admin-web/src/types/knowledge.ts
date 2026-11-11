/**
 * 知识中心契约（对应 backend `src/modules/knowledge`）。
 *
 * 状态维度是三套并存、不要合并：
 * - `KnowledgeVersionStatus`：版本工作流 DRAFT → APPROVED → PUBLISHED → DISABLED；
 * - `KnowledgeParseStatus`：解析结果（PARSED / PARTIAL / OCR_REQUIRED …）；
 * - `KnowledgeUserStatus`：后端面向普通用户折叠出的单一状态，列表与工作台只认它。
 */
import type { PageResult } from '@/types/api'

export interface MutationMessageResponse {
  message: string
}

export const knowledgeDocTypes = [
  'SPECIFICATION',
  'DETAIL_ATLAS',
  'STANDARD',
  'APPLICATION_GUIDE',
  'MATERIAL_COMPARISON',
  'COMPANY_PROFILE',
  'THERMAL_FORMULA',
  'OTHER',
] as const
export type KnowledgeDocType = (typeof knowledgeDocTypes)[number]

export const knowledgeVersionStatuses = [
  'DRAFT',
  'APPROVED',
  'PUBLISHED',
  'DISABLED',
] as const
export type KnowledgeVersionStatus = (typeof knowledgeVersionStatuses)[number]

export const knowledgeParseStatuses = [
  'PENDING',
  'PARSING',
  'PARSED',
  'PARTIAL',
  'OCR_REQUIRED',
  'FAILED',
  'NO_TEXT_LAYER',
  'SEARCH_SOURCE_REQUIRED',
] as const
export type KnowledgeParseStatus = (typeof knowledgeParseStatuses)[number]

export const knowledgeUsageModes = ['AI_ENABLED', 'BROWSE_ONLY'] as const
export type KnowledgeUsageMode = (typeof knowledgeUsageModes)[number]

export const knowledgePipelineStatuses = [
  'UPLOAD_PENDING',
  'UPLOADED',
  'PARSING',
  'CHUNKING',
  'REVIEW_PENDING',
  'PUBLISHED',
  'FAILED',
] as const
export type KnowledgePipelineStatus = (typeof knowledgePipelineStatuses)[number]

export const knowledgeUserStatuses = [
  'PENDING_PARSE',
  'PARSING',
  'READY_TO_VERIFY',
  'READY',
  'PARSE_FAILED',
  'SEARCHABLE_FILE_REQUIRED',
] as const
export type KnowledgeUserStatus = (typeof knowledgeUserStatuses)[number]

export const knowledgeDocumentHealthStatuses = [
  'NEEDS_ACTION',
  'READY',
  'BROWSE_ONLY',
  'PUBLISHED',
  'PENDING_REVIEW',
] as const
export type KnowledgeDocumentHealthStatus =
  (typeof knowledgeDocumentHealthStatuses)[number]

export const knowledgeAiAvailabilityStatuses = [
  'AVAILABLE',
  'BROWSE_ONLY',
  'UNAVAILABLE',
] as const
export type KnowledgeAiAvailabilityStatus =
  (typeof knowledgeAiAvailabilityStatuses)[number]

export const knowledgeContentSources = [
  'ORIGINAL_FILE',
  'PAGE_DRIVEN',
  'NOT_READY',
] as const
export type KnowledgeContentSource = (typeof knowledgeContentSources)[number]

/* ===== 分类 ===== */

export interface KnowledgeCategory {
  id: string
  parentId: string | null
  name: string
  code: string
  sortOrder: number
  enabled: boolean
  description: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeCategoryInput {
  name: string
  code: string
  parentId?: string | null
  sortOrder?: number
  description?: string | null
  enabled?: boolean
}

/* ===== 文档 ===== */

export interface KnowledgeDocumentVersionBrief {
  id?: string
  version: number
  status: KnowledgeVersionStatus
  parseStatus: KnowledgeParseStatus
  pipelineStatus: KnowledgePipelineStatus
  usageMode: KnowledgeUsageMode
  fileId: string | null
  pageCount: number | null
  parser: string | null
}

export interface KnowledgeDocument {
  id: string
  title: string
  docNumber: string | null
  docType: KnowledgeDocType
  sourceOrg: string | null
  issueDate: string | null
  effectiveDate: string | null
  evidenceLevel: string | null
  allowedPurposes: string[]
  categoryId: string | null
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  recommendPriority?: number | null
  status: 'ACTIVE' | 'DISABLED'
  currentVersionId: string | null
  publishedVersionId?: string | null
  workingVersionId?: string | null
  userStatus?: KnowledgeUserStatus
  healthStatus: KnowledgeDocumentHealthStatus
  aiAvailabilityStatus: KnowledgeAiAvailabilityStatus
  healthBlockers: string[]
  healthWarnings: string[]
  /** 第一张已维护页面的预签名缩略图；列表卡片只展示业务封面 */
  coverImageUrl?: string | null
  currentVersion: KnowledgeDocumentVersionBrief | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeDocumentInput {
  title: string
  docType?: KnowledgeDocType
  docNumber?: string | null
  sourceOrg?: string | null
  issueDate?: string | null
  effectiveDate?: string | null
  evidenceLevel?: string | null
  allowedPurposes?: string[]
  categoryId?: string | null
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  recommendPriority?: number | null
}

export interface KnowledgeDocumentVersion {
  id: string
  documentId: string
  version: number
  fileId: string | null
  title: string
  status: KnowledgeVersionStatus
  pipelineStatus: KnowledgePipelineStatus
  parseStatus: KnowledgeParseStatus
  usageMode: KnowledgeUsageMode
  pageCount: number | null
  parser: string | null
  evidenceLevel: string | null
  changeNote: string | null
  effectiveDate: string | null
  expiryDate: string | null
  createdById: string | null
  approvedById: string | null
  approvedAt: string | null
  approvalNote: string | null
  publishedById: string | null
  publishedAt: string | null
  updatedById: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeDocumentDetail {
  document: KnowledgeDocument
  versions: KnowledgeDocumentVersion[]
}

export interface KnowledgeDocumentQuery {
  page: number
  pageSize: number
  status?: 'ACTIVE' | 'DISABLED'
  docType?: KnowledgeDocType
  categoryId?: string
  keyword?: string
  healthStatus?: KnowledgeDocumentHealthStatus
  userStatus?: KnowledgeUserStatus
}

/* ===== 文档工作区 ===== */

export interface KnowledgeWorkspaceFile {
  id: string
  name: string
  mimeType?: string
  sizeBytes?: number
}

export interface KnowledgeWorkspaceLastJob {
  id: string
  status: 'QUEUED' | 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'OCR_REQUIRED'
  progress: number
  stage: string | null
  errorMessage: string | null
  userMessage: string | null
  errorCode: string | null
  attempts: number
  startedAt: string | null
  finishedAt: string | null
}

export interface KnowledgeWorkspace {
  document: {
    id: string
    title: string
    docType: KnowledgeDocType
    docNumber?: string | null
    categoryId?: string | null
    currentVersionId: string | null
    publishedVersionId: string | null
  }
  currentVersion: {
    id: string
    versionNo: number
    userStatus: KnowledgeUserStatus
    parseStatus: KnowledgeParseStatus
    status: KnowledgeVersionStatus
    pipelineStatus: KnowledgePipelineStatus
  } | null
  primaryFile: KnowledgeWorkspaceFile | null
  searchableFile?: { id: string; name: string } | null
  parsing: {
    lastJob: KnowledgeWorkspaceLastJob | null
    /** Mammoth/文本通道；成功时资料可检索，不因页面失败整份标失败 */
    textParsing?: 'READY' | 'FAILED' | null
    /** LibreOffice/PDF 页图通道 */
    pageRendering?: 'READY' | 'FAILED' | 'SKIPPED' | null
    pageRenderingComplete?: boolean | null
    pageRenderingError?: { code: string; message: string } | null
    previewRendered?: number | null
    previewFailed?: number | null
  }
  summary: {
    pageCount: number
    tocCount: number
    sectionCount: number
    canAskAi: boolean
    canPublish: boolean
    canRetry: boolean
    /** 后端给出的发布阻断原因（中文）；canPublish=false 时只消费这里，不前端推断 */
    publishBlockers?: string[]
    publishBlockerCodes?: Array<string | null>
    contentSource?: KnowledgeContentSource
  }
  actions: {
    canRetry: boolean
    canReplaceFile: boolean
    canBindSearchSource: boolean
    canRetryPageRender?: boolean
  }
}

/* ===== 页面 / 分块 / 索引 ===== */

export type PageRecognitionStatus =
  'PENDING' | 'PROCESSING' | 'REVIEW_REQUIRED' | 'CONFIRMED' | 'FAILED'

export interface KnowledgePageListItem {
  id: string
  pageNumber: number
  physicalPageNumber: number
  pageLabel: string | null
  pageLabelSource?: string | null
  pageLabelVerified?: boolean | null
  pageTitle: string | null
  parsedText?: string | null
  extractedText?: string | null
  hasTables: boolean
  hasImages: boolean
  sectionPath: string | null
  pageImageUrl: string | null
  recognitionStatus: PageRecognitionStatus | null
  lastRecognitionError?: string | null
  versionEditable?: boolean | null
}

/** 页面识别进度汇总：全部字段由后端统计，前端不按页面列表自行累加 */
export interface KnowledgePageRecognitionSummary {
  total: number
  pending: number
  processing: number
  reviewRequired: number
  confirmed: number
  failed: number
  missingImage: number
}

export interface KnowledgeVersionPagesResult extends PageResult<KnowledgePageListItem> {
  pageRecognitionSummary: KnowledgePageRecognitionSummary
}

export interface KnowledgeBatchConfirmResult {
  success: Array<{ pageId: string; physicalPageNumber: number }>
  failed: Array<{ pageId: string; code: string; reason: string }>
  skipped: Array<{ pageId: string; code: string; reason: string }>
}

/** 热工表可核对字段：与后端 page_recognition sourceColumn.fieldKey 一致 */
export const pageRecognitionThermalFields = [
  'thicknessMm',
  'lambda',
  'alpha',
  'rValue',
  'productThermalResistance',
  'totalThermalResistance',
  'kValue',
] as const
export type PageRecognitionThermalField =
  (typeof pageRecognitionThermalFields)[number]

export type PageRecognitionSourceRegion =
  'THERMAL_TABLE' | 'DIAGRAM' | 'UNKNOWN'

export type PageRecognitionColumnScope =
  'LAYER' | 'PRODUCT' | 'CONSTRUCTION' | 'UNKNOWN'

/** 材料行（构造层）。name 必填，其余缺失即保持 null，前端不补算 */
export interface PageRecognitionLayer {
  sourceRegion?: PageRecognitionSourceRegion
  order?: number | null
  sourceLayerLabel?: string | null
  sourceGroupLabel?: string | null
  name: string
  thicknessMm?: number | null
  lambda?: number | null
  alpha?: number | null
  rValue?: number | null
}

/** 原表某个档位对材料层的引用；layerIndex 只在本构造 layers 内有效 */
export interface PageRecognitionLayerValue {
  layerIndex: number
  thicknessMm?: number | null
  rValue?: number | null
  thicknessText?: string | null
  rValueText?: string | null
}

/** 档位（厚度档）以及原图逐字段数字证据 */
export interface PageRecognitionOption {
  productSpecId?: string | null
  catalogProductId?: string | null
  thicknessMm?: number | null
  productThermalResistance?: number | null
  totalThermalResistance?: number | null
  kValue?: number | null
  sourceRowLabel?: string | null
  fieldEvidence?: Partial<
    Record<
      | 'thicknessMm'
      | 'productThermalResistance'
      | 'totalThermalResistance'
      | 'kValue',
      string | null
    >
  >
  layerValues?: PageRecognitionLayerValue[]
}

/** 原表栏目：人工核对时保留原表头/符号/单位，确认后用于证据校验 */
export interface PageRecognitionSourceColumn {
  fieldKey: PageRecognitionThermalField
  label: string
  groupLabel?: string | null
  symbol?: string | null
  unit?: string | null
  scope: PageRecognitionColumnScope
}

/** 一组构造（一个编号下的体系 + 材料行 + 厚度档位） */
export interface PageRecognitionSystem {
  schemeId?: string | null
  systemName?: string | null
  specClass?: 'I' | 'II' | 'III' | null
  constructionCode?: string | null
  constructionCodeEvidence?: string | null
  rawConstructionLabel?: string | null
  applicationPart?: 'EXTERNAL_WALL' | 'ROOF' | null
  roofForm?: 'SLOPED' | 'FLAT' | null
  placement?: 'UPRIGHT' | 'INVERTED' | null
  waterproofGrade?: string | null
  sourceColumns?: PageRecognitionSourceColumn[]
  sourceTableHeaders?: {
    identifier?: string
    diagram?: string
    layers?: string
  }
  diagramNotes?: string[]
  baseMaterial?: string | null
  baseThicknessMm?: number | null
  layers?: PageRecognitionLayer[]
  options?: PageRecognitionOption[]
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  recommendPriority?: number | null
}

/** 识别结构化草稿（schemaVersion 2）；缺省字段一律视为「原图没有」，不补算 */
export interface PageRecognitionResult {
  schemaVersion?: 2
  pageLabel?: string | null
  pageLabelEvidence?: string | null
  pageTitle?: string | null
  fullText: string
  systems: PageRecognitionSystem[]
  notes?: string[]
  warnings?: string[]
}

/** 页面识别结果（当前用于核对：页码、标题、正文与识别状态） */
export interface KnowledgePageRecognition {
  pageId: string
  versionId: string
  documentId: string
  physicalPageNumber: number
  pageLabel: string | null
  pageTitle: string | null
  parsedText: string | null
  pageImageUrl: string | null
  recognitionStatus: PageRecognitionStatus | null
  recognitionModel: string | null
  recognitionConfidence: number | null
  recognitionWarnings: string[]
  /** 当前候选（AI 新结果或上次人工保存的草稿） */
  structuredData: PageRecognitionResult | null
  draftStructuredData: PageRecognitionResult | null
  /** 上次人工确认的快照：重新识别失败时仍保留 */
  confirmedStructuredData: PageRecognitionResult | null
  confirmedAt: string | null
  lastRecognitionAt: string | null
  lastRecognitionError: string | null
  lastRecognitionErrorCode?: string | null
  recognitionRunId?: string | null
  reviewIssues?: string[]
  imageWarnings: string[]
  versionStatus: KnowledgeVersionStatus
  versionEditable: boolean
}

export interface KnowledgeExtractedTextResult {
  chunkCount: number
  text: string
}

export const knowledgeChunkContentTypes = [
  'PARAGRAPH',
  'TITLE',
  'SECTION',
  'CLAUSE',
  'TABLE',
  'NOTE',
  'FORMULA',
  'IMAGE_CAPTION',
] as const
export type KnowledgeChunkContentType =
  (typeof knowledgeChunkContentTypes)[number]

export interface KnowledgeChunk {
  id: string
  chunkIndex: number
  content: string
  contentType: KnowledgeChunkContentType
  sourcePage: number | null
  pageEnd: number | null
  sourceSection: string | null
  headingLevel: number | null
  keywords: string[] | null
  aliasTerms: string[] | null
  citationAnchor: string | null
  sortWeight: number | null
  searchText: string | null
  metadata: Record<string, unknown> | null
  annotation: string | null
  invalid: boolean | null
  invalidReason: string | null
  editedAt: string | null
}

export interface KnowledgeChunkEditInput {
  keywords?: string[]
  heading?: string | null
  headingLevel?: number
  citationAnchor?: string | null
  annotation?: string | null
  invalid?: boolean
  invalidReason?: string | null
}

export type KnowledgeIndexStatus =
  'INDEX_PENDING' | 'INDEXING' | 'INDEX_READY' | 'INDEX_FAILED'

/** 问答内容索引：`indexRevision !== contentRevision` 即内容已变化、需要更新 */
export interface KnowledgeVersionIndex {
  versionId: string
  indexStatus: KnowledgeIndexStatus
  indexDirty: boolean
  indexBuiltAt: string | null
  indexRevision: number
  contentRevision: number
}

export interface KnowledgeIndexRebuildResult {
  versionId: string
  pageCount: number
  indexedPageCount: number
  sectionCount: number
  blockCount: number
  chunkCount: number
  indexRevision: number
  contentRevision: number
  indexReady: boolean
  stale: boolean
}

/* ===== 抓取源 / 解析任务 / 检索日志 ===== */

export interface KnowledgeCrawlerSource {
  id: string
  name: string
  baseUrl: string
  downloadUrlPattern: string
  docType: KnowledgeDocType
  enabled: boolean
  lastCrawledAt: string | null
  lastCrawlStatus: 'SUCCESS' | 'FAILED' | null
  lastErrorMessage: string | null
  operatorRemark: string | null
  createdById: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeCrawlerSourceInput {
  name: string
  baseUrl: string
  downloadUrlPattern: string
  docType: KnowledgeDocType
  enabled?: boolean
  operatorRemark?: string | null
}

export const knowledgeParsingJobStatuses = [
  'QUEUED',
  'ACTIVE',
  'COMPLETED',
  'FAILED',
  'OCR_REQUIRED',
] as const
export type KnowledgeParsingJobStatus =
  (typeof knowledgeParsingJobStatuses)[number]

export interface KnowledgeParsingJob {
  id: string
  versionId: string
  documentId: string
  documentTitle: string | null
  versionNo: number | null
  status: KnowledgeParsingJobStatus
  stage: string | null
  progress: number
  attempts: number
  errorCode: string | null
  errorMessage: string | null
  userMessage: string | null
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeParsingJobQuery {
  page: number
  pageSize: number
  documentId?: string
  versionId?: string
  status?: KnowledgeParsingJobStatus
}

export interface KnowledgeSearchLog {
  id: string
  userId: string | null
  userName: string | null
  rawQuery: string
  normalizedQuery: string
  matchMode: string | null
  topHitTitle: string | null
  topHitScore: number | null
  hitCount: number | null
  tookMs: number | null
  createdAt: string
}

export interface KnowledgeSearchLogQuery {
  page: number
  pageSize: number
  keyword?: string
  userId?: string
}

/* ===== 别名 ===== */

export const knowledgeTermTypes = [
  'KEYWORD',
  'SYNONYM',
  'ENTITY',
  'CLAUSE_NO',
] as const
export type KnowledgeTermType = (typeof knowledgeTermTypes)[number]

export interface KnowledgeAlias {
  id: string
  term: string
  alias: string
  termType: KnowledgeTermType
  scope: string
  enabled: boolean
  createdById: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeAliasInput {
  term: string
  alias: string
  termType?: KnowledgeTermType
  scope?: string
  enabled?: boolean
}

export interface KnowledgeAliasQuery {
  page: number
  pageSize: number
  term?: string
  alias?: string
}

/* ===== 排序规则 ===== */

export interface KnowledgeRankingRule {
  key: string
  name: string
  weight: number
  enabled: boolean
  description: string | null
  updatedAt: string
}

/* ===== 检索与评测 ===== */

export interface KnowledgeSearchHit {
  documentId: string
  versionId?: string
  pageId?: string | null
  retrievalUnit?: 'DOCUMENT' | 'SECTION' | 'PAGE' | 'BLOCK' | 'CHUNK'
  content?: string
  sourceTitle: string
  sourceSection: string | null
  headingPath?: string[] | null
  version?: number
  docNumber: string | null
  citationAnchor: string | null
  sourcePage: number | null
  pageEnd: number | null
  physicalPageNumber?: number | null
  pageLabel?: string | null
  pageTitle?: string | null
  score?: number | null
  hitReason?: string
  matchReasons?: string[]
  matchedTerms?: string[]
  snippet: string
  contentType?: string
  evidenceLevel?: string | null
  usageScope: string[] | null
  region: string | null
}

export interface KnowledgeSearchQuery {
  query: string
  docType?: KnowledgeDocType
  categoryId?: string
  region?: string
  purpose?: string
  limit?: number
}

export interface KnowledgeSearchResult {
  items: KnowledgeSearchHit[]
  took: number
}

export const knowledgeEvaluationJudgements = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PARTIAL',
] as const
export type KnowledgeEvaluationJudgement =
  (typeof knowledgeEvaluationJudgements)[number]

export interface KnowledgeEvaluation {
  id: string
  query: string
  normalizedQuery: string
  parsedKeywords: string[] | null
  expectedDocumentId: string | null
  expectedPage: number | null
  actualTopResults: Record<string, unknown>[] | null
  judgement: KnowledgeEvaluationJudgement
  judgedById: string | null
  judgedAt: string | null
  note: string | null
  createdById: string | null
  createdAt: string
  updatedAt: string
}

export interface KnowledgeEvaluationInput {
  query: string
  expectedDocumentId?: string
  expectedPage?: number
}

export interface KnowledgeEvaluationQuery {
  page: number
  pageSize: number
  judgement?: KnowledgeEvaluationJudgement | 'ALL'
}

/* ===== 版本内检索调试（test-inspect，answer 恒为 null） ===== */

export interface KnowledgeVersionTestQaRequest {
  query: string
  reasoningMode?: 'OFF' | 'ON'
  limit?: number
}

export interface KnowledgeVersionTestInspectRequest {
  query: string
  limit?: number
}

export interface KnowledgeTestInspectSource {
  title: string
  pageLabel?: string | null
  physicalPageNumber?: number | null
  quote?: string | null
  pageId?: string | null
}

export interface KnowledgeTestInspectChunk {
  chunkId?: string | null
  content?: string | null
  pageId?: string | null
  traceable?: boolean
  retrievalUnit?: string | null
  sourceType?: string | null
  physicalPageNumber?: number | null
  pageLabel?: string | null
  documentId?: string | null
  versionId?: string | null
  score?: number | null
}

export interface KnowledgeVersionTestInspectResult {
  answer: null
  taskType?: string | null
  sources: KnowledgeTestInspectSource[]
  retrievedChunks: KnowledgeTestInspectChunk[]
}

/* ===== 问答 SSE ===== */

export interface KnowledgeQaRequest {
  query: string
  categoryId?: string
  docType?: KnowledgeDocType
  region?: string
  purpose?: string
  limit?: number
}

export type KnowledgeQaSseEvent =
  | { type: 'progress'; data: { message?: string } }
  | { type: 'delta'; data: { text?: string } }
  | { type: 'sources'; data: { items?: KnowledgeQaSource[] } }
  | { type: 'done'; data: { stopped?: boolean } }
  | { type: 'stopped'; data: Record<string, unknown> }
  | { type: 'error'; data: { message?: string } }
  | { type: 'message'; data: { message?: string } }

export interface KnowledgeQaSource {
  title: string
  documentId?: string
  pageLabel?: string | null
  physicalPageNumber?: number | null
  quote?: string | null
  snippet?: string | null
}

/* ===== 公开知识（兼容，只读） ===== */

export interface PublicLibraryDocumentItem {
  id: string
  title: string
  docNumber: string | null
  docType: KnowledgeDocType
  versionId: string
  version: number
  pageCount: number | null
  region: string | null
  publishedAt: string | null
}

export interface PublicLibraryDocumentQuery {
  page: number
  pageSize: number
  categoryId?: string
  docType?: KnowledgeDocType
  keyword?: string
  sort?: 'latest' | 'title'
}

export interface KnowledgeVersionSection {
  id: string
  parentId: string | null
  title: string
  level: number
  sectionPath: string[]
  startPage: number | null
  endPage: number | null
  sortOrder: number
}

export interface PublicLibraryDocumentDetail {
  document: {
    id: string
    title: string
    versionId: string
    version: number
    docNumber: string | null
    docType: string
    visibility: string
    projectId: string | null
  }
  sections: KnowledgeVersionSection[]
}

export interface KnowledgeTocItem {
  id: string
  parentId: string | null
  title: string
  level: number
  sortOrder: number
  pageLabel: string | null
  physicalPageNumber: number | null
  source: string
  confidence: number | null
  status?: string | null
  sectionId?: string | null
  children?: KnowledgeTocItem[]
}

export interface PublicLibraryTocResult {
  items: KnowledgeTocItem[]
}

export interface PublicLibraryPageListItem {
  id: string
  pageNumber: number
  physicalPageNumber?: number
  pageLabel?: string | null
  pageTitle?: string | null
  hasTables: boolean
  hasImages: boolean
  sectionPath: string | null
}

export interface PublicLibraryPageDetail {
  id: string
  pageNumber: number
  physicalPageNumber: number
  pageLabel: string | null
  pageTitle: string | null
  fullText: string
  extractedText: string
  pageImageUrl: string | null
}
