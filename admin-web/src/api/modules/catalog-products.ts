import type {
  CatalogProduct,
  CatalogProductCompareInput,
  CatalogProductCompareResult,
  CatalogProductInput,
  CatalogProductMutationResult,
  CatalogProductPageResult,
  CatalogProductQuery,
} from '@/types/catalog-product'
import { api } from '@/api/http/client'

const PRODUCTS_PREFIX = '/api/v1/platform/products'

export function fetchCatalogProducts(
  query: CatalogProductQuery,
  signal?: AbortSignal
): Promise<CatalogProductPageResult> {
  return api.get<CatalogProductPageResult>(PRODUCTS_PREFIX, {
    params: query,
    signal,
  })
}

export function fetchCatalogProduct(
  id: string,
  signal?: AbortSignal
): Promise<CatalogProduct> {
  return api.get<CatalogProduct>(
    `${PRODUCTS_PREFIX}/${encodeURIComponent(id)}`,
    { signal }
  )
}

export function createCatalogProduct(
  input: CatalogProductInput
): Promise<CatalogProductMutationResult> {
  return api.post<CatalogProductMutationResult>(PRODUCTS_PREFIX, input)
}

/** 更新用 PUT（后端按整体字段覆盖），不是 PATCH */
export function updateCatalogProduct(
  id: string,
  input: Partial<CatalogProductInput>
): Promise<CatalogProductMutationResult> {
  return api.put<CatalogProductMutationResult>(
    `${PRODUCTS_PREFIX}/${encodeURIComponent(id)}`,
    input
  )
}

export function deleteCatalogProduct(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${PRODUCTS_PREFIX}/${encodeURIComponent(id)}`
  )
}

export function compareCatalogProducts(
  input: CatalogProductCompareInput
): Promise<CatalogProductCompareResult> {
  return api.post<CatalogProductCompareResult>(`${PRODUCTS_PREFIX}/compare`, {
    explainWithAi: input.explainWithAi,
    productIds: input.productIds,
  })
}

/** 知识库里的产品候选（图集构造档位），与产品管理的产品是两套数据 */
export interface KnowledgeProductCandidate {
  id: string
  source: 'KNOWLEDGE'
  pageTitle: string | null
  systemName: string
  constructionCode: string | null
  /** 该页 systems 里的序号：有的页没写构造编号，只能靠它区分同页的几套构造 */
  systemIndex: number
  thicknessMm: number
  kValue: number | null
  totalThermalResistance: number | null
  pageId: string
  pageLabel: string | null
}

export function fetchKnowledgeProductCandidates(): Promise<{ items: KnowledgeProductCandidate[] }> {
  return api.get<{ items: KnowledgeProductCandidate[] }>(
    `${PRODUCTS_PREFIX}/knowledge-candidates`
  )
}

/** 对比对象：产品管理的产品或知识库图集构造档位 */
export interface CompareSourceItem {
  source: 'PRODUCT' | 'KNOWLEDGE'
  id: string
}

export interface CompareMatrixItem {
  key: string
  source: 'PRODUCT' | 'KNOWLEDGE'
  sourceLabel: string
  title: string
  subtitle: string | null
}

export interface CompareMatrixDimension {
  key: string
  label: string
  unit: string | null
  values: Array<{ key: string; display: string }>
}

export interface CompareSourcesResult {
  items: CompareMatrixItem[]
  dimensions: CompareMatrixDimension[]
  traditional: Array<{
    id: string
    name: string
    level: string | null
    thermalConductivity: number
    correctionFactor: number
    combustionGrade: string
    thicknessRatioVsVicp: string
  }>
  notes: string[]
  aiExplanation: string | null
}

/** 产品与知识库混选对比：勾哪几个就比哪几个 */
export function compareProductSources(input: {
  sources: CompareSourceItem[]
  explainWithAi?: boolean
}): Promise<CompareSourcesResult> {
  return api.post<CompareSourcesResult>(`${PRODUCTS_PREFIX}/compare`, {
    sources: input.sources,
    explainWithAi: input.explainWithAi,
  })
}

export interface VicpBarDto {
  key: string
  source: 'PRODUCT' | 'KNOWLEDGE'
  title: string
  subtitle: string | null
  thicknessMm: number | null
  kValue: number | null
  lambda: number | null
  alpha: number | null
  grade: string | null
  baseResistance: number
  estimated: boolean
  warnings: string[]
}

export interface TraditionalRowDto {
  id: string
  name: string
  lambda: number
  alpha: number
  grade: string
  thicknessMm: number
  ratio: number | null
}

export interface VicpVsTraditionalResult {
  targetK: number
  tables: Array<{ vicp: VicpBarDto; rows: TraditionalRowDto[] }>
  notes: string[]
}

/** 产品对比的本意：VICP 产品/构造 vs 传统保温材料，同一目标 K 下各自要多厚 */
export function compareVicpWithTraditional(input: {
  targetK: number
  vicpSources: CompareSourceItem[]
  materialIds?: string[]
}): Promise<VicpVsTraditionalResult> {
  return api.post<VicpVsTraditionalResult>(`${PRODUCTS_PREFIX}/compare-traditional`, input)
}
