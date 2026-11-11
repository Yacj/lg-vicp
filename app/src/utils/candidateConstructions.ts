import type { KnowledgeRenderConstruction } from '@/api/reference-page'
import type { SolutionCandidate } from '@/api/solution-types'

/**
 * 原版热工参数表的表头定义（与图集一致）：
 * 编号 | 热阻 | 外墙主断面（传热阻 R、传热系数 K）
 * 这里只声明"表头长什么样"，数值全部来自候选本身，不做任何换算。
 */
const SOURCE_COLUMNS = [
  {
    fieldKey: 'productThermalResistance' as const,
    label: '热阻',
    unit: '(m²·K)/W',
    scope: 'PRODUCT' as const
  },
  {
    fieldKey: 'totalThermalResistance' as const,
    label: '传热阻R',
    groupLabel: '外墙主断面',
    symbol: 'R',
    unit: '[(m²·K)/W]',
    scope: 'CONSTRUCTION' as const
  },
  {
    fieldKey: 'kValue' as const,
    label: '传热系数K',
    groupLabel: '外墙主断面',
    symbol: 'K',
    unit: '[W/(m²·K)]',
    scope: 'CONSTRUCTION' as const
  }
]

/**
 * 把推荐候选投影成「参考页热工参数表」用的构造结构。
 *
 * 只是换一个展示形状：构造分组 = 同一构造编号下的各厚度档位，
 * 数值原样搬运，不做任何补算或改写——表格本身由 ThermalPageTable（原版）负责渲染。
 */
export function candidateConstructions(candidates: SolutionCandidate[]): KnowledgeRenderConstruction[] {
  const groups = new Map<string, SolutionCandidate[]>()
  for (const candidate of candidates) {
    const key = candidate.schemeId || candidate.constructionCode || candidate.systemName || candidate.candidateId
    groups.set(key, [...(groups.get(key) ?? []), candidate])
  }
  return [...groups.entries()].map(([key, rows]) => {
    const first = rows[0]!
    return {
      constructionId: key,
      constructionCode: first.constructionCode ?? null,
      title: first.schemeName ?? null,
      systemName: first.systemName ?? null,
      baseMaterial: first.substrateMaterial ?? null,
      baseThicknessMm: first.substrateThickness ?? null,
      sourceColumns: SOURCE_COLUMNS,
      sourceTableHeaders: { identifier: '编号', layers: '构造层' },
      layers: [],
      options: rows.map(row => ({
        optionId: row.candidateId,
        thicknessMm: row.thicknessMm ?? null,
        productThermalResistance: row.productThermalResistance ?? null,
        totalThermalResistance: row.totalThermalResistance ?? null,
        kValue: row.kValue ?? null
      }))
    }
  })
}
