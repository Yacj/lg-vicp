import type {
  PageRecognitionLayer,
  PageRecognitionOption,
  PageRecognitionSystem,
  PageRecognitionThermalField,
} from '@/types/knowledge'

/**
 * 识别构造表格行模型：与旧版 admin-web 的构造热工表保持一致。
 *
 * 关键规则（不能简化）：
 * - 一个构造内，厚度档位要逐档展开成独立行，挂在「变厚度材料层」下面，
 *   材料名 / λ / α 用合并单元格贯通整档，热阻与整构造数值每档独立；
 * - 变厚度层优先取「所有档位都只引用同一层」的声明层，其次取唯一候选层；
 *   识别不出变厚度层时，档位单独排在构造末尾，不猜归属；
 * - 编号列合并整个构造，构造简图列同理；
 * - 数值缺失一律显示「—」，不补算、不做单位换算。
 */

export interface ThermalTableRow {
  key: string
  systemIndex: number
  /** 构造在整表中的起止行，用于编号 / 简图列合并 */
  systemStart: number
  systemLength: number
  kind: 'layer' | 'option'
  layer: PageRecognitionLayer | null
  layerIndex?: number
  order: number | null
  option?: PageRecognitionOption
  /** 档位行的分组起止行，用于材料名 / λ / α 合并 */
  groupStart: number
  groupLength: number
}

export interface ThermalColumnHeader {
  label: string
  unit: string
}

const FALLBACK_HEADER: Record<
  PageRecognitionThermalField,
  ThermalColumnHeader
> = {
  thicknessMm: { label: '分层厚度', unit: 'mm' },
  lambda: { label: '导热系数', unit: 'W/(m·K)' },
  alpha: { label: '修正系数 α', unit: '' },
  rValue: { label: '热阻', unit: '(m²·K)/W' },
  productThermalResistance: { label: '档位热阻', unit: '(m²·K)/W' },
  totalThermalResistance: { label: '传热阻', unit: '(m²·K)/W' },
  kValue: { label: '传热系数 K', unit: 'W/(m²·K)' },
}

/** 变厚度材料层：厚度与热阻留空、λ 与 α 有值的层，由档位逐档给出厚度 */
function variableLayerIndex(system: PageRecognitionSystem): number | undefined {
  const layers = system.layers ?? []
  const options = system.options ?? []
  const candidates =
    options.length > 1
      ? layers
          .map((layer, index) => ({ index, layer }))
          .filter(
            ({ layer }) =>
              layer.sourceRegion !== 'DIAGRAM' &&
              layer.thicknessMm == null &&
              layer.rValue == null &&
              layer.lambda != null &&
              layer.alpha != null
          )
      : []

  const referenced = new Set<number>()
  options.forEach((option) =>
    option.layerValues?.forEach((value) => referenced.add(value.layerIndex))
  )
  const declaredIndex = referenced.size === 1 ? [...referenced][0] : undefined
  const declared =
    declaredIndex != null &&
    options.every(
      (option) =>
        (option.layerValues ?? []).filter(
          (value) => value.layerIndex === declaredIndex
        ).length === 1
    ) &&
    layers[declaredIndex]?.sourceRegion !== 'DIAGRAM'
      ? declaredIndex
      : undefined

  if (declared != null) {
    return declared
  }
  if (referenced.size === 0 && candidates.length === 1) {
    return candidates[0]?.index
  }
  return undefined
}

export function buildThermalRows(
  systems: PageRecognitionSystem[]
): ThermalTableRow[] {
  const rows: ThermalTableRow[] = []

  systems.forEach((system, systemIndex) => {
    const start = rows.length
    const layers = system.layers ?? []
    const options = system.options ?? []
    const variable = variableLayerIndex(system)

    const pushOptions = (
      layer: PageRecognitionLayer | null,
      order: number | null,
      layerIndex?: number
    ) => {
      const groupStart = rows.length
      options.forEach((option, index) => {
        rows.push({
          key: `s${systemIndex}-o${layerIndex ?? 'x'}-${index}`,
          systemIndex,
          systemStart: start,
          systemLength: 0,
          kind: 'option',
          layer,
          layerIndex,
          order,
          option,
          groupStart,
          groupLength: options.length,
        })
      })
    }

    layers.forEach((layer, index) => {
      // 构造简图行的文字放到简图列，不进入热工表材料行
      if (layer.sourceRegion === 'DIAGRAM') {
        return
      }
      const order = layer.order ?? index + 1
      if (index === variable && options.length > 0) {
        pushOptions(layer, order, index)
        return
      }
      rows.push({
        key: `s${systemIndex}-l${index}`,
        systemIndex,
        systemStart: start,
        systemLength: 0,
        kind: 'layer',
        layer,
        layerIndex: index,
        order,
        groupStart: rows.length,
        groupLength: 1,
      })
    })

    if (options.length > 0 && variable == null) {
      pushOptions(null, null)
    }

    const length = rows.length - start
    for (let index = start; index < rows.length; index += 1) {
      const row = rows[index]
      if (row) {
        row.systemStart = start
        row.systemLength = length
      }
    }
  })

  return rows
}

function consistentValue<T>(
  systems: PageRecognitionSystem[],
  pick: (system: PageRecognitionSystem) => T | undefined
): T | undefined {
  const values = systems.map(pick)
  const first = values[0]
  if (first === undefined) {
    return undefined
  }
  return values.every((value) => value === first) ? first : undefined
}

export function tableTextHeaders(systems: PageRecognitionSystem[]): {
  identifier: string
  diagram: string
  layers: string
} {
  return {
    identifier:
      consistentValue(
        systems,
        (system) => system.sourceTableHeaders?.identifier
      ) ?? '编号',
    diagram:
      consistentValue(
        systems,
        (system) => system.sourceTableHeaders?.diagram
      ) ?? '构造简图',
    layers:
      consistentValue(systems, (system) => system.sourceTableHeaders?.layers) ??
      '构造层',
  }
}

/** 只有各组来源栏目名称/符号/单位/指标对象完全一致时才用原表头，否则退回工程标签 */
export function thermalColumnHeader(
  systems: PageRecognitionSystem[],
  field: PageRecognitionThermalField
): ThermalColumnHeader {
  const columns = systems.map((system) => {
    const own = (system.sourceColumns ?? []).filter(
      (column) => column.fieldKey === field
    )
    return own.length === 1 ? own[0] : undefined
  })
  const first = columns[0]
  const mismatched = columns.some(
    (column) =>
      !column ||
      column.label !== first?.label ||
      column.symbol !== first?.symbol ||
      column.unit !== first?.unit ||
      column.scope !== first?.scope
  )
  if (!first || mismatched) {
    return FALLBACK_HEADER[field]
  }
  const label =
    first.symbol && !first.label.includes(first.symbol)
      ? `${first.label} ${first.symbol}`
      : first.label
  return { label, unit: first.unit || '' }
}

/** 整构造两列共用的分组表头；各组分组名不一致时不猜，交由调用方兜底 */
export function thermalGroupHeader(systems: PageRecognitionSystem[]): string {
  const names = systems.map((system) => {
    const resistance = (system.sourceColumns ?? []).filter(
      (column) => column.fieldKey === 'totalThermalResistance'
    )
    const k = (system.sourceColumns ?? []).filter(
      (column) => column.fieldKey === 'kValue'
    )
    return resistance.length === 1 &&
      k.length === 1 &&
      resistance[0]?.groupLabel === k[0]?.groupLabel
      ? resistance[0]?.groupLabel
      : undefined
  })
  const first = names[0]
  return first && names.every((name) => name === first) ? first : ''
}

export function systemDiagramNotes(system: PageRecognitionSystem): string[] {
  const notes = [
    ...(system.diagramNotes ?? []),
    ...(system.layers ?? [])
      .filter((layer) => layer.sourceRegion === 'DIAGRAM')
      .map((layer) =>
        `${layer.sourceLayerLabel || layer.order || ''} ${layer.name}`.trim()
      ),
  ]
  return notes.filter(Boolean)
}

export function systemLabel(system: PageRecognitionSystem, index = 0): string {
  return (
    system.rawConstructionLabel ||
    system.constructionCode ||
    system.systemName ||
    `第 ${index + 1} 组构造`
  )
}

/** 材料列显示：有原表行标签时用「标签 · 材料名」，否则用「序号. 材料名」 */
export function layerLabel(row: ThermalTableRow): string {
  const name = row.layer?.name || row.option?.sourceRowLabel || '厚度档位'
  if (row.layer?.sourceLayerLabel) {
    return `${row.layer.sourceLayerLabel} · ${name}`
  }
  return row.order != null ? `${row.order}. ${name}` : name
}

export function thermalCellValue(
  row: ThermalTableRow,
  field: 'thicknessMm' | 'lambda' | 'alpha' | 'rValue'
): number | null {
  if (row.kind === 'layer') {
    return row.layer?.[field] ?? null
  }
  if (field === 'thicknessMm') {
    return row.option?.thicknessMm ?? null
  }
  if (field === 'lambda' || field === 'alpha') {
    // 档位行共用变厚度层的 λ / α，与原表合并单元格一致
    return row.layer?.[field] ?? null
  }
  // 档位热阻只认该档对当层的原文数值，不拿产品整体热阻顶替
  const values = (row.option?.layerValues ?? []).filter(
    (value) => value.layerIndex === row.layerIndex
  )
  return values.length === 1 ? (values[0]?.rValue ?? null) : null
}

export function formatThermalNumber(
  value: number | null | undefined,
  decimals = 3
): string {
  if (value == null || !Number.isFinite(value)) {
    return '—'
  }
  const rounded = Number(value.toFixed(decimals))
  return rounded === value ? value.toFixed(decimals) : String(value)
}

export function formatPlainNumber(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : String(value)
}
