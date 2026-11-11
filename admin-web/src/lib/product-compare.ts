/**
 * 产品对比投影（纯函数）。
 *
 * 甲方边界：不渲染任何评分 / 排名 / 权重维度，即使旧接口回传也过滤掉；
 * 缺失值统一显示「暂无可靠资料」，不做推断。
 */
import type {
  CatalogProduct,
  CatalogProductCompareDimension,
  CatalogProductCompareEvidenceRef,
  CatalogProductCompareField,
  CatalogProductCompareResult,
  CatalogProductCompareThermalStatus,
} from '@/types/catalog-product'
import {
  catalogProductFieldLabel,
  formatCatalogProductFieldValue,
} from '@/lib/catalog-product'

export const PRODUCT_COMPARE_MISSING_VALUE = '暂无可靠资料'

export const PRODUCT_COMPARE_AI_DISCLAIMER =
  'AI说明基于系统已有产品资料和知识依据生成，不代表系统已建立固定评分或最终推荐规则。'

export const PRODUCT_COMPARE_THERMAL_UNAVAILABLE = '当前暂无热工计算结果'

const FORBIDDEN_DIMENSION_KEYS = new Set([
  'score',
  'scores',
  'rank',
  'ranking',
  'weight',
  'weights',
  'totalScore',
  '总分',
  '排名',
  '权重',
  '性价比分数',
])

export interface ProductCompareCellView {
  productId: string
  display: string
  insufficient: boolean
}

export interface ProductCompareDimensionView {
  key: string
  label: string
  insufficient: boolean
  note?: string
  cells: ProductCompareCellView[]
}

export interface ProductCompareSourceView {
  id: string
  label: string
  type: string
}

export interface ProductCompareThermalView {
  dimensions: ProductCompareDimensionView[]
  hasData: boolean
}

export interface ProductCompareWorkbenchView {
  products: CatalogProduct[]
  dimensions: ProductCompareDimensionView[]
  aiExplanation: string | null
  sources: ProductCompareSourceView[]
  missingNotes: string[]
  thermalStatus: CatalogProductCompareThermalStatus
  thermalResults: unknown[] | null
  showThermalResults: boolean
  thermal: ProductCompareThermalView
}

export function buildCompareProductIds(
  ownerProductId: string,
  compareProductIds: readonly string[]
): string[] {
  const owner = ownerProductId.trim()
  const rest = compareProductIds
    .map((id) => id.trim())
    .filter((id) => id.length > 0 && id !== owner)
  return owner ? [owner, ...uniqueIds(rest)] : uniqueIds(rest)
}

export function isForbiddenCompareDimensionKey(key: string): boolean {
  const normalized = key.trim()
  if (FORBIDDEN_DIMENSION_KEYS.has(normalized)) {
    return true
  }
  return /^(score|rank|weight|总分|排名|权重)/i.test(normalized)
}

export function formatCompareCellDisplay(
  fieldKey: string,
  value: unknown,
  insufficient?: boolean
): string {
  if (insufficient || value === null || value === undefined || value === '') {
    return PRODUCT_COMPARE_MISSING_VALUE
  }
  const formatted = formatCatalogProductFieldValue(fieldKey, value)
  return formatted === '—' ? PRODUCT_COMPARE_MISSING_VALUE : formatted
}

interface ThermalFieldSpec {
  key: string
  label: string
  aliases: readonly string[]
  format?: (value: number) => string
  text?: boolean
}

const THERMAL_FIELD_SPECS: readonly ThermalFieldSpec[] = [
  {
    aliases: ['thicknessMm', 'thickness'],
    format: (value) => `${value} mm`,
    key: 'thicknessMm',
    label: '厚度',
  },
  {
    aliases: ['productThermalResistance', 'productResistance'],
    key: 'productThermalResistance',
    label: '产品层热阻',
  },
  {
    aliases: ['totalThermalResistance', 'totalResistance', 'rValue'],
    key: 'totalThermalResistance',
    label: '总热阻',
  },
  { aliases: ['kValue'], key: 'kValue', label: 'K' },
  {
    aliases: ['sourcePageLabel', 'pageLabel', 'source'],
    key: 'source',
    label: '来源',
    text: true,
  },
]

function pickThermalField(
  item: Record<string, unknown>,
  spec: ThermalFieldSpec
): string | null {
  for (const alias of spec.aliases) {
    const value = item[alias]
    if (value === null || value === undefined || value === '') {
      continue
    }
    if (spec.text) {
      return typeof value === 'string' ? value : String(value)
    }
    const numeric = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(numeric)) {
      continue
    }
    return spec.format ? spec.format(numeric) : String(numeric)
  }
  return null
}

/** 热工结果按产品维度投影为表格：厚度 / 产品层热阻 / 总热阻 / K / 来源 */
export function projectThermalComparison(
  products: readonly { id: string }[],
  thermalResults: readonly unknown[]
): ProductCompareThermalView {
  const items = thermalResults.map((item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : {}
  )
  if (items.length === 0) {
    return { dimensions: [], hasData: false }
  }

  const byProductId = new Map<string, Record<string, unknown>>()
  items.forEach((item, index) => {
    const productId = typeof item.productId === 'string' ? item.productId : null
    if (productId) {
      byProductId.set(productId, item)
      return
    }
    const product = products[index]
    if (product) {
      byProductId.set(product.id, item)
    }
  })

  const dimensions = THERMAL_FIELD_SPECS.map((spec) => {
    const cells: ProductCompareCellView[] = products.map((product) => {
      const item = byProductId.get(product.id)
      const display = item ? pickThermalField(item, spec) : null
      return {
        display: display ?? PRODUCT_COMPARE_MISSING_VALUE,
        insufficient: display == null,
        productId: product.id,
      }
    })
    return {
      cells,
      insufficient: cells.every((cell) => cell.insufficient),
      key: spec.key,
      label: spec.label,
    }
  })

  return {
    dimensions,
    hasData: dimensions.some((dimension) => !dimension.insufficient),
  }
}

function fieldsToDimensions(
  fields: readonly CatalogProductCompareField[],
  products: readonly CatalogProduct[]
): CatalogProductCompareDimension[] {
  return fields.map((field) => {
    const byProduct = new Map(field.values.map((item) => [item.productId, item.value]))
    return {
      items: products.map((product) => {
        const value = byProduct.get(product.id)
        const missing = value === null || value === undefined || value === ''
        return {
          insufficient: missing,
          productId: product.id,
          value: missing ? null : (value as string | number | null),
        }
      }),
      key: field.field,
      label: catalogProductFieldLabel(field.field),
      sourceType: 'PRODUCT_FIELD',
    }
  })
}

function projectDimensions(
  result: CatalogProductCompareResult,
  products: readonly CatalogProduct[]
): ProductCompareDimensionView[] {
  const raw =
    Array.isArray(result.dimensions) && result.dimensions.length > 0
      ? result.dimensions
      : fieldsToDimensions(result.fields ?? [], products)

  return raw
    .filter((dimension) => !isForbiddenCompareDimensionKey(dimension.key))
    // 热工维度由后端以 JSON 字符串透传，改由专用热工表呈现，主表不再重复展示
    .filter((dimension) => dimension.key !== 'thermal')
    .map((dimension) => ({
      cells: products.map((product) => {
        const item = dimension.items.find((row) => row.productId === product.id)
        const insufficient = Boolean(
          item?.insufficient || item?.value === null || item?.value === undefined || item?.value === ''
        )
        return {
          display: formatCompareCellDisplay(
            dimension.key,
            item?.value,
            insufficient || item?.insufficient
          ),
          insufficient,
          productId: product.id,
        }
      }),
      insufficient: Boolean(dimension.insufficient),
      key: dimension.key,
      label: dimension.label || catalogProductFieldLabel(dimension.key),
      note: dimension.note,
    }))
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)]
}

function uniqueNotes(notes: readonly string[] | undefined): string[] {
  return [...new Set((notes ?? []).map((item) => item.trim()).filter(Boolean))]
}

function uniqueSources(
  sources: readonly ProductCompareSourceView[]
): ProductCompareSourceView[] {
  const seen = new Set<string>()
  const result: ProductCompareSourceView[] = []
  for (const source of sources) {
    const key = `${source.type}:${source.id}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(source)
  }
  return result
}

function projectSources(
  refs: readonly CatalogProductCompareEvidenceRef[] | undefined,
  products: readonly CatalogProduct[]
): ProductCompareSourceView[] {
  const fromRefs = (refs ?? []).map((ref) => ({
    id: ref.id,
    label: ref.label || ref.id,
    type: ref.type,
  }))
  if (fromRefs.length > 0) {
    return uniqueSources(fromRefs)
  }
  return uniqueSources(
    products.map((product) => ({
      id: product.id,
      label: product.name,
      type: 'CATALOG_PRODUCT',
    }))
  )
}

export function projectProductCompareWorkbench(
  result: CatalogProductCompareResult
): ProductCompareWorkbenchView {
  const products = result.products ?? []
  const dimensions = projectDimensions(result, products)
  const thermalStatus = result.thermal?.status ?? 'NOT_AVAILABLE'
  const thermalResults = Array.isArray(result.thermal?.results)
    ? result.thermal.results
    : []
  const showThermalResults =
    thermalStatus === 'AVAILABLE' && thermalResults.length > 0

  return {
    aiExplanation: result.aiExplanation?.trim() || null,
    dimensions,
    missingNotes: uniqueNotes(result.missingNotes),
    products,
    showThermalResults,
    sources: projectSources(result.evidenceRefs, products),
    thermal: projectThermalComparison(
      products,
      showThermalResults ? thermalResults : []
    ),
    thermalResults: showThermalResults ? thermalResults : null,
    thermalStatus,
  }
}
