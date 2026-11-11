/** 热工计算契约（对齐旧 B 端 `types/thermal.ts` 中计算相关部分） */

export const thermalCalcModes = [
  'REFERENCE_TABLE',
  'EQUIVALENT',
  'LAYERED',
] as const

export type ThermalCalcMode = (typeof thermalCalcModes)[number]

export interface ThermalCalcRequest {
  mode: ThermalCalcMode
  schemeId: string
  productSpecId: string
  thicknessMm: number
  regionCode?: string
  ruleCode?: string
  projectId?: string
  /** 仅参考构造：附带一份系统验算值用于与参考值对账（不改变参考值与判定） */
  includeVerification?: boolean
}

export interface ThermalCalcFieldError {
  field: string
  code: string
  message: string
}

export interface ThermalCalcExecution {
  valid: boolean
  errors: ThermalCalcFieldError[]
  notes: string[]
  record: ThermalCalcRecord | null
}

/**
 * 计算记录：全量冻结快照，历史结果不随后台参数漂移。
 * layers / steps / rule / standard 是后端透传结构，前端只做投影读取。
 */
export interface ThermalCalcRecord {
  id: string
  requestId: string | null
  mode: ThermalCalcMode
  projectId: string | null
  ruleId: string | null
  ruleVersion: number | null
  standardLimitId: string | null
  limitVersion: number | null
  input: Record<string, unknown>
  layers: unknown[]
  parameters: unknown[]
  rule: Record<string, unknown> | null
  standard: Record<string, unknown> | null
  formulas: Record<string, unknown>
  steps: unknown[]
  result: Record<string, unknown>
  createdById: string | null
  createdAt: string
}

/** ---------------------------------------------------------------- 地区标准限值 */

export type ThermalReviewStatus =
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'DISABLED'
  | 'REJECTED'

export type ThermalApplicationPart = 'EXTERNAL_WALL' | 'ROOF'
export type ThermalBuildingType = 'RESIDENTIAL' | 'PUBLIC'

/**
 * 一条限值 = 城市 × 标准 × 部位 × 建筑类型。
 * `applicationPart` / `buildingType` 同时为空表示「尚未按部位/类型核验」，
 * 此时不能据此断言工程达标，C 端只显示标准名称。
 */
export interface ThermalStandardLimit {
  id: string
  regionCode: string
  version: number
  regionName: string
  basisCode: string
  basisName: string
  clauseRef: string
  limitKValue: number
  applicationPart: ThermalApplicationPart | null
  buildingType: ThermalBuildingType | null
  /** true 表示原文是「低于」，判定用严格小于 */
  limitKExclusive: boolean
  /** 图集/标准原文页次（业务页码） */
  sourcePageLabel: string | null
  changeNote: string | null
  evidenceSource: string | null
  evidenceRef: string | null
  evidenceLevel: 'A' | 'B' | 'C' | null
  status: ThermalReviewStatus
  effectiveAt: string | null
  expiresAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ThermalStandardLimitQuery {
  page: number
  pageSize: number
  keyword?: string
  regionCode?: string
  applicationPart?: ThermalApplicationPart
  buildingType?: ThermalBuildingType
  status?: ThermalReviewStatus
}

export interface ThermalStandardLimitInput {
  regionCode: string
  regionName: string
  basisCode: string
  basisName: string
  clauseRef: string
  limitKValue: number
  applicationPart?: ThermalApplicationPart | null
  buildingType?: ThermalBuildingType | null
  limitKExclusive?: boolean
  sourcePageLabel?: string | null
  evidenceSource?: string | null
  evidenceRef?: string | null
  evidenceLevel?: 'A' | 'B' | 'C' | null
}

/** ---------------------------------------------------------------- 图集热工参考集与档位 */

export type ThermalCalculationMode = 'EQUIVALENT' | 'LAYERED'

/**
 * 一张参考集 = 一张图集选用表（某个分系统的当量表或分层表）。
 * 集上的 `calculationMode` / `recommendPriority` 是**文档级配置**，行级为空时继承。
 */
export interface ThermalReferenceSet {
  id: string
  code: string
  version: number
  name: string
  description: string | null
  atlasDocumentId: string | null
  calculationMode: ThermalCalculationMode | null
  recommendPriority: number | null
  changeNote: string | null
  evidenceSource: string | null
  evidenceLevel: 'A' | 'B' | 'C' | null
  status: ThermalReviewStatus
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

/** 一条档位 = 构造编号 × 厚度。`schemeCode` 等由列表接口带出，用于人工核对。 */
export interface ThermalReferenceRow {
  id: string
  setId: string
  schemeId: string
  productSpecId: string
  schemeCode?: string
  schemeName?: string
  systemName?: string
  thicknessMm: number
  productThermalResistance: number
  totalThermalResistance: number
  kValue: number
  rawThickness: string
  rawKValue: string
  evidenceSource: string
  evidenceRef: string
  evidenceLevel: 'A' | 'B' | 'C'
  sourcePageLabel: string | null
  calculationMode: ThermalCalculationMode | null
  recommendPriority: number | null
  pageLabelVerified: boolean
  sortOrder: number
}

export interface ThermalReferenceSetQuery {
  page: number
  pageSize: number
  keyword?: string
  status?: ThermalReviewStatus
}

export interface ThermalRowQuery {
  page: number
  pageSize: number
  keyword?: string
  calculationMode?: ThermalCalculationMode
}

export interface ThermalRowSettingsInput {
  ids: string[]
  calculationMode?: ThermalCalculationMode | null
  recommendPriority?: number | null
  pageLabelVerified?: boolean
}
