/** 产品中心展示口径（纯函数） */
import type { CatalogProductStatus } from '@/types/catalog-product'

export type BadgeTone =
  | 'success'
  | 'warning'
  | 'info'
  | 'secondary'
  | 'destructive-soft'

export const catalogProductStatusMeta: Record<
  CatalogProductStatus,
  { label: string; tone: BadgeTone }
> = {
  ACTIVE: { label: '启用', tone: 'success' },
  DISABLED: { label: '停用', tone: 'secondary' },
}

export const PRODUCT_SPEC_CLASS_LABELS: Record<string, string> = {
  I: 'I型',
  II: 'II型',
  III: 'III型',
}

/** 对比维度字段 → 中文名，未知字段原样展示 */
const COMPARE_FIELD_LABELS: Record<string, string> = {
  categoryId: '产品分类',
  correctionFactor: '修正系数',
  name: '产品名称',
  productType: '产品类型',
  sortOrder: '排序',
  specClass: '规格分类',
  status: '状态',
  summary: '简介',
  thermalConductivity: '导热系数',
  thicknessOptionsMm: '可选厚度',
}

export function catalogProductFieldLabel(field: string): string {
  return COMPARE_FIELD_LABELS[field] ?? field
}

export function formatCatalogProductFieldValue(
  field: string,
  value: unknown
): string {
  if (field === 'status' && (value === 'ACTIVE' || value === 'DISABLED')) {
    return catalogProductStatusMeta[value].label
  }
  if (field === 'specClass' && typeof value === 'string' && value) {
    return PRODUCT_SPEC_CLASS_LABELS[value] ?? value
  }
  if (field === 'thicknessOptionsMm' && Array.isArray(value)) {
    return value.join('、')
  }
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  return String(value)
}

/** 表格里的数值列：保留原始精度，空值显示破折号 */
export function formatNullableNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : '—'
}

/** 可选厚度去重升序，提交前统一口径 */
export function normalizeThicknessOptions(values: readonly number[]): number[] {
  return [...new Set(values.filter((value) => Number.isFinite(value) && value > 0))].sort(
    (a, b) => a - b
  )
}
