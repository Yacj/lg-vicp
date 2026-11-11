/** 主数据契约（热工计算只读「已发布产品规格」） */

export type ProductSpecClass = 'I' | 'II' | 'III'

export interface ProductSpec {
  id: string
  seriesId: string
  specCode: string
  /** 产品系列中文名，仅已发布列表接口返回，用于面向业务人员展示 */
  seriesName?: string | null
  specClass: ProductSpecClass
  thicknessMm: number
  version: number
  status: string
  createdAt: string
  updatedAt: string
}
