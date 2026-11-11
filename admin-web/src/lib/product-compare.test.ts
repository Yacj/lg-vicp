import { describe, expect, it } from 'vitest'
import type { CatalogProductCompareResult } from '@/types/catalog-product'
import {
  buildCompareProductIds,
  isForbiddenCompareDimensionKey,
  PRODUCT_COMPARE_MISSING_VALUE,
  projectProductCompareWorkbench,
  projectThermalComparison,
} from './product-compare'

function product(id: string, name: string) {
  return {
    categoryId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    id,
    knowledgeDocumentIds: [],
    name,
    sortOrder: 0,
    status: 'ACTIVE' as const,
    summary: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('buildCompareProductIds', () => {
  it('puts the owner first and removes duplicates', () => {
    expect(buildCompareProductIds('a', ['b', 'a', 'b', ''])).toEqual(['a', 'b'])
  })

  it('returns only compare ids when no owner is chosen', () => {
    expect(buildCompareProductIds('', ['b', 'c'])).toEqual(['b', 'c'])
  })
})

describe('isForbiddenCompareDimensionKey', () => {
  it('blocks scoring / ranking / weighting dimensions', () => {
    expect(isForbiddenCompareDimensionKey('score')).toBe(true)
    expect(isForbiddenCompareDimensionKey('总分')).toBe(true)
    expect(isForbiddenCompareDimensionKey('weightedRank')).toBe(true)
    expect(isForbiddenCompareDimensionKey('thermalConductivity')).toBe(false)
  })
})

describe('projectProductCompareWorkbench', () => {
  const base: CatalogProductCompareResult = {
    aiExplanation: '  两产品保温性能接近  ',
    dimensions: [
      {
        items: [
          { productId: 'p1', value: 0.041 },
          { productId: 'p2', insufficient: true },
        ],
        key: 'thermalConductivity',
        label: '导热系数',
      },
      {
        items: [{ productId: 'p1', value: 9 }],
        key: 'score',
        label: '性价比分数',
      },
      {
        items: [{ productId: 'p1', value: '{"a":1}' }],
        key: 'thermal',
        label: '热工',
      },
    ],
    missingNotes: [' 缺少检测报告 ', '缺少检测报告'],
    products: [product('p1', '岩棉板'), product('p2', '挤塑板')],
    thermal: {
      results: [],
      status: 'NOT_AVAILABLE',
    },
  }

  it('drops forbidden and thermal dimensions from the matrix', () => {
    const view = projectProductCompareWorkbench(base)
    expect(view.dimensions.map((dimension) => dimension.key)).toEqual([
      'thermalConductivity',
    ])
  })

  it('marks missing cells and keeps product order', () => {
    const view = projectProductCompareWorkbench(base)
    const cells = view.dimensions[0]?.cells ?? []
    expect(cells.map((cell) => cell.productId)).toEqual(['p1', 'p2'])
    expect(cells[0]?.display).toBe('0.041')
    expect(cells[1]?.display).toBe(PRODUCT_COMPARE_MISSING_VALUE)
    expect(cells[1]?.insufficient).toBe(true)
  })

  it('falls back to fields[] when dimensions are absent', () => {
    const view = projectProductCompareWorkbench({
      ...base,
      dimensions: [],
      fields: [
        {
          field: 'summary',
          same: false,
          values: [
            { productId: 'p1', value: 'A 级防火' },
            { productId: 'p2', value: null },
          ],
        },
      ],
    })
    expect(view.dimensions[0]?.label).toBe('简介')
    expect(view.dimensions[0]?.cells[0]?.display).toBe('A 级防火')
    expect(view.dimensions[0]?.cells[1]?.insufficient).toBe(true)
  })

  it('trims ai text, dedupes notes and falls back to product sources', () => {
    const view = projectProductCompareWorkbench(base)
    expect(view.aiExplanation).toBe('两产品保温性能接近')
    expect(view.missingNotes).toEqual(['缺少检测报告'])
    expect(view.sources.map((source) => source.type)).toEqual([
      'CATALOG_PRODUCT',
      'CATALOG_PRODUCT',
    ])
  })

  it('hides thermal results unless status is AVAILABLE with rows', () => {
    const view = projectProductCompareWorkbench({
      ...base,
      thermal: { results: [{ productId: 'p1', thicknessMm: 100 }], status: 'PENDING' },
    })
    expect(view.showThermalResults).toBe(false)
    expect(view.thermalResults).toBeNull()
    expect(view.thermal.hasData).toBe(false)
  })
})

describe('projectThermalComparison', () => {
  it('maps thermal fields per product and formats thickness', () => {
    const view = projectThermalComparison(
      [{ id: 'p1' }, { id: 'p2' }],
      [
        {
          kValue: 0.42,
          productId: 'p1',
          sourcePageLabel: '图集 P12',
          thicknessMm: 100,
          totalThermalResistance: 2.1,
        },
      ]
    )
    expect(view.hasData).toBe(true)
    const thickness = view.dimensions.find((item) => item.key === 'thicknessMm')
    expect(thickness?.cells[0]?.display).toBe('100 mm')
    expect(thickness?.cells[1]?.display).toBe(PRODUCT_COMPARE_MISSING_VALUE)
    const source = view.dimensions.find((item) => item.key === 'source')
    expect(source?.cells[0]?.display).toBe('图集 P12')
  })

  it('returns empty view for no results', () => {
    expect(projectThermalComparison([{ id: 'p1' }], [])).toEqual({
      dimensions: [],
      hasData: false,
    })
  })
})
