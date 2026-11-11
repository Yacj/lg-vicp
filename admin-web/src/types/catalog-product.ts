/** 产品中心契约（对齐旧 B 端 `types/catalog-product.ts` 与后端 `/platform/products`） */
import type { PageQuery, PageResult } from './api'

export const catalogProductStatuses = ['ACTIVE', 'DISABLED'] as const
export type CatalogProductStatus = (typeof catalogProductStatuses)[number]

export type CatalogProductSpecClass = 'I' | 'II' | 'III'

export interface CatalogProduct {
  id: string
  name: string
  categoryId: string | null
  summary: string | null
  productType?: string | null
  specClass?: CatalogProductSpecClass | null
  thermalConductivity?: number | null
  correctionFactor?: number | null
  thicknessOptionsMm?: number[]
  productCategory?: 'VICP' | 'TRADITIONAL' | 'OTHER'
  recordType?: 'PRODUCT' | 'MATERIAL_REFERENCE'
  lambdaMode?: 'SINGLE' | 'MAX' | 'RANGE'
  lambdaMax?: number | null
  combustionGradeCode?: string | null
  combustionGradeStandard?: string | null
  sourceText?: string | null
  recommendable?: boolean
  comparable?: boolean
  status: CatalogProductStatus
  sortOrder: number
  knowledgeDocumentIds: string[]
  createdAt: string
  updatedAt: string
}

export interface CatalogProductQuery extends PageQuery {
  keyword?: string
  status?: CatalogProductStatus
}

export interface CatalogProductInput {
  name: string
  categoryId?: string | null
  summary?: string | null
  productType?: string | null
  specClass?: CatalogProductSpecClass | null
  thermalConductivity?: number | null
  correctionFactor?: number | null
  thicknessOptionsMm?: number[]
  productCategory?: 'VICP' | 'TRADITIONAL' | 'OTHER'
  recordType?: 'PRODUCT' | 'MATERIAL_REFERENCE'
  lambdaMode?: 'SINGLE' | 'MAX' | 'RANGE'
  lambdaMax?: number | null
  combustionGradeCode?: string | null
  combustionGradeStandard?: string | null
  sourceText?: string | null
  recommendable?: boolean
  comparable?: boolean
  status?: CatalogProductStatus
  sortOrder?: number
  knowledgeDocumentIds?: string[]
}

export interface CatalogProductMutationResult {
  message: string
  product: CatalogProduct
}

export type CatalogProductPageResult = PageResult<CatalogProduct>

export interface CatalogProductCompareFieldValue {
  productId: string
  value: unknown
}

export interface CatalogProductCompareField {
  field: string
  values: CatalogProductCompareFieldValue[]
  same: boolean
}

export interface CatalogProductCompareEvidenceRef {
  type: string
  id: string
  label: string
  productId?: string
}

export interface CatalogProductCompareDimensionItem {
  productId: string
  value?: string | number | null
  evidenceRefs?: CatalogProductCompareEvidenceRef[]
  insufficient?: boolean
  note?: string
}

export interface CatalogProductCompareDimension {
  key: string
  label: string
  sourceType?: string
  items: CatalogProductCompareDimensionItem[]
  insufficient?: boolean
  note?: string
}

export type CatalogProductCompareThermalStatus =
  | 'NOT_AVAILABLE'
  | 'PENDING'
  | 'AVAILABLE'

export interface CatalogProductCompareThermal {
  status: CatalogProductCompareThermalStatus
  results?: unknown[]
}

export interface CatalogProductCompareInput {
  productIds: string[]
  explainWithAi?: boolean
}

/**
 * 产品对比响应。优先消费 `dimensions[]`，`fields` 仅兼容旧接口；
 * `ranking` / `scores` 即使回传也不作为功能依赖。
 */
/** 固定对标基准：传统保温材料（口径与客户手里的对比表一致） */
export interface TraditionalBaselineRow {
  id: string
  name: string
  level: string | null
  thermalConductivity: number
  correctionFactor: number
  combustionGrade: string
  thicknessRatioVsVicp: string
}

export interface CatalogProductCompareResult {
  products: CatalogProduct[]
  traditional?: TraditionalBaselineRow[]
  dimensions?: CatalogProductCompareDimension[]
  fields?: CatalogProductCompareField[]
  aiExplanation: string | null
  evidenceRefs?: CatalogProductCompareEvidenceRef[]
  missingNotes?: string[]
  thermal?: CatalogProductCompareThermal
  ranking?: null
  scores?: null
}
