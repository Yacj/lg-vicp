/** 构造体系契约（热工计算只读「已发布构造方案」及其层表） */

export const constructionLayerTypes = [
  'BASE_LAYER',
  'PRODUCT_LAYER',
  'FIXING_LAYER',
  'VARIABLE_LAYER',
] as const

export type ConstructionLayerType = (typeof constructionLayerTypes)[number]

export interface ConstructionScheme {
  id: string
  systemId: string
  schemeCode: string
  isDefault?: boolean
  name: string
  substrateMaterial: string
  substrateThickness: number | null
  drawingFileId: string | null
  atlasPage: string | null
  version: number
  status: string
  createdAt: string
  updatedAt: string
}

export interface ConstructionLayer {
  id: string
  schemeId: string
  layerOrder: number
  layerType: ConstructionLayerType
  layerName: string
  materialId: string | null
  thickness: number | null
}

export interface ConstructionSchemeProductOption {
  id: string
  schemeId: string
  productSpecId: string
  minThickness: number
  maxThickness: number
  defaultThickness: number | null
}

/** 已发布构造方案详情：含构造层与可用产品规格区间 */
export interface ConstructionSchemeDetail extends ConstructionScheme {
  layers: ConstructionLayer[]
  productOptions: ConstructionSchemeProductOption[]
}
