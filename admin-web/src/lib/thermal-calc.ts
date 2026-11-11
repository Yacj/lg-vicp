/**
 * 热工计算结果投影（纯函数）。
 *
 * 铁律（AGENTS 第 6 节）：
 * - 数值全部来自后端冻结快照，**前端不重算 R / K**；
 * - 层热阻按步骤 key 的层序取（`layer_N` / `product_N`），不按下标猜；
 * - 层热阻、产品热阻、整体热阻三者口径分开，标签必须写清；
 * - 查表命中行由后端排好序，前端不插值、不重排。
 */
import type { ThermalCalcMode, ThermalCalcRecord } from '@/types/thermal'

export const THERMAL_CALC_MODE_OPTIONS: readonly {
  label: string
  value: ThermalCalcMode
}[] = [
  { label: '查表取值', value: 'REFERENCE_TABLE' },
  { label: '整体计算', value: 'EQUIVALENT' },
  { label: '逐层计算', value: 'LAYERED' },
]

export function thermalCalcModeLabel(mode: ThermalCalcMode): string {
  return (
    THERMAL_CALC_MODE_OPTIONS.find((item) => item.value === mode)?.label ?? mode
  )
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/**
 * 数值展示：默认 8 位小数并去掉无意义尾零。
 * 甲方热工表是全精度浮点，位数太少会被当成算错，位数太多又铺满界面。
 */
export function formatThermalNumber(
  value: number | null | undefined,
  digits = 8
): string {
  if (value == null || !Number.isFinite(value)) {
    return '—'
  }
  const fixed = value.toFixed(digits)
  return fixed.includes('.')
    ? fixed.replace(/0+$/, '').replace(/\.$/, '')
    : fixed
}

/** 从后端快照读取结论，不在前端重算 */
export function thermalCalcConclusion(record: ThermalCalcRecord): string {
  const result = asRecord(record.result)
  const kValue = asNumber(result.kValue) ?? asNumber(result.resultK)
  const compliant =
    typeof result.compliant === 'boolean' ? result.compliant : null
  const parts: string[] = []
  if (kValue != null) {
    parts.push(`传热系数 K = ${kValue} W/(m²·K)`)
  }
  if (compliant === true) {
    parts.push('满足限值要求')
  } else if (compliant === false) {
    parts.push('不满足限值要求')
  }
  return parts.length > 0 ? parts.join('；') : '已返回计算快照，请核对方公式与步骤。'
}

export interface ThermalCalcStepLine {
  label: string
  formula: string
  value: string
}

export function thermalCalcStepLines(
  record: ThermalCalcRecord
): ThermalCalcStepLine[] {
  return (Array.isArray(record.steps) ? record.steps : []).flatMap((step) => {
    const item = asRecord(step)
    const label =
      typeof item.label === 'string'
        ? item.label
        : typeof item.key === 'string'
          ? item.key
          : '步骤'
    const formula = typeof item.formula === 'string' ? item.formula : ''
    const numeric = asNumber(item.value)
    const value =
      numeric != null
        ? formatThermalNumber(numeric)
        : item.value == null
          ? ''
          : String(item.value)
    return [{ formula, label, value }]
  })
}

export function thermalCalcFormulaLines(
  record: ThermalCalcRecord
): Array<{ key: string; value: string }> {
  return Object.entries(record.formulas ?? {}).map(([key, value]) => ({
    key,
    value: value == null ? '—' : String(value),
  }))
}

/** 图集查表命中行（后端 REFERENCE_TABLE 快照 `result.candidates[]`） */
export interface ThermalCalcReferenceCandidate {
  setId: string | null
  setCode: string | null
  setName: string | null
  schemeId: string | null
  setVersion: number | null
  thicknessMm: number | null
  productThermalResistance: number | null
  totalThermalResistance: number | null
  kValue: number | null
  compliant: boolean | null
  evidenceSource: string | null
  evidenceRef: string | null
  evidenceLevel: string | null
}

export function thermalCalcReferenceCandidates(
  record: ThermalCalcRecord
): ThermalCalcReferenceCandidate[] {
  const result = asRecord(record.result)
  return (Array.isArray(result.candidates) ? result.candidates : [])
    .map(asRecord)
    .map((item) => ({
      compliant: typeof item.compliant === 'boolean' ? item.compliant : null,
      evidenceLevel: asText(item.evidenceLevel),
      evidenceRef: asText(item.evidenceRef),
      evidenceSource: asText(item.evidenceSource),
      kValue: asNumber(item.kValueRounded) ?? asNumber(item.kValue),
      productThermalResistance: asNumber(item.productThermalResistance),
      schemeId: asText(item.schemeId),
      setCode: asText(item.setCode),
      setId: asText(item.setId),
      setName: asText(item.setName),
      setVersion: asNumber(item.setVersion),
      thicknessMm: asNumber(item.thicknessMm),
      totalThermalResistance:
        asNumber(item.totalThermalResistanceRounded) ??
        asNumber(item.totalThermalResistance),
    }))
}

/** 构造层类型中文名（与后端 layerType 枚举一一对应） */
export const THERMAL_LAYER_TYPE_LABELS: Record<string, string> = {
  BASE_LAYER: '基层',
  FIXING_LAYER: '固定层',
  PRODUCT_LAYER: '产品层',
  VARIABLE_LAYER: '可变层',
}

export interface ThermalCalcVerificationLayer {
  order: number
  name: string
  layerTypeLabel: string
  thicknessMm: number | null
  lambda: number | null
  correctionFactor: number | null
  rValue: number | null
}

export interface ThermalCalcVerification {
  mode: 'EQUIVALENT' | 'LAYERED'
  modeLabel: string
  thicknessBasis: 'SCHEME_LAYERS' | 'PRODUCT_TOTAL' | null
  ruleCode: string | null
  ruleVersion: number | null
  productResistance: number | null
  totalResistance: number | null
  kValue: number | null
  layers: ThermalCalcVerificationLayer[]
  compare: {
    referenceProductResistance: number | null
    referenceTotalResistance: number | null
    referenceKValue: number | null
    productResistanceDelta: number | null
    totalResistanceDelta: number | null
    kValueDelta: number | null
    kValueDeltaPercent: number | null
  } | null
}

/** 读后端验算快照；没有则返回 null，不猜、不前端重算 */
export function thermalCalcReferenceVerification(
  record: ThermalCalcRecord
): ThermalCalcVerification | null {
  const result = asRecord(record.result)
  const raw = asRecord(result.verification)
  const mode = asText(raw.mode)
  if (mode !== 'EQUIVALENT' && mode !== 'LAYERED') {
    return null
  }
  const basis = asText(raw.thicknessBasis)
  const compare = asRecord(raw.compare)
  const layers = (Array.isArray(raw.layers) ? raw.layers : [])
    .map(asRecord)
    .map((item) => {
      const layerType = asText(item.layerType)
      return {
        correctionFactor: asNumber(item.correctionFactor),
        lambda: asNumber(item.lambda),
        layerTypeLabel: layerType
          ? (THERMAL_LAYER_TYPE_LABELS[layerType] ?? layerType)
          : '',
        name: asText(item.layerName) ?? '未命名构造层',
        order: asNumber(item.layerOrder) ?? 0,
        rValue: asNumber(item.r),
        thicknessMm: asNumber(item.thicknessMm),
      }
    })
  return {
    compare:
      Object.keys(compare).length > 0
        ? {
            kValueDelta: asNumber(compare.kValueDelta),
            kValueDeltaPercent: asNumber(compare.kValueDeltaPercent),
            productResistanceDelta: asNumber(compare.productResistanceDelta),
            referenceKValue: asNumber(compare.referenceKValue),
            referenceProductResistance: asNumber(
              compare.referenceProductResistance
            ),
            referenceTotalResistance: asNumber(compare.referenceTotalResistance),
            totalResistanceDelta: asNumber(compare.totalResistanceDelta),
          }
        : null,
    kValue: asNumber(raw.kValue),
    layers,
    mode,
    modeLabel:
      mode === 'LAYERED'
        ? '分层法（按方案层厚度）'
        : '整体当量法（按产品总厚）',
    productResistance: asNumber(raw.productResistance),
    ruleCode: asText(raw.ruleCode),
    ruleVersion: asNumber(raw.ruleVersion),
    thicknessBasis:
      basis === 'SCHEME_LAYERS' || basis === 'PRODUCT_TOTAL' ? basis : null,
    totalResistance: asNumber(raw.totalResistance),
  }
}

/**
 * 验算与参考值是否一致：K 值相对差 0.1% 或绝对差 0.0005，取两者较大。
 * 只用于界面给出「一致 / 有差异」的结论，不做任何数值修正。
 */
export function thermalCalcVerificationConsistent(
  verification: ThermalCalcVerification
): boolean | null {
  const { kValueDelta, referenceKValue } = verification.compare ?? {}
  if (kValueDelta == null || referenceKValue == null) {
    return null
  }
  const tolerance = Math.max(0.0005, Math.abs(referenceKValue) * 0.001)
  return Math.abs(kValueDelta) <= tolerance
}

export interface ThermalCalcResultSummary {
  mode: ThermalCalcMode
  productResistance: number | null
  /** PRODUCT_EQUIVALENT_TOTAL = 产品整体；PRODUCT_LAYER_ROWS_ONLY = 只含产品层行 */
  productResistanceScope: string | null
  totalResistance: number | null
  /** 各层热阻之和 ΣR（不含内外表面换热阻） */
  layersResistanceSum: number | null
  kValue: number | null
  limitKValue: number | null
  compliant: boolean | null
  thicknessMm: number | null
  totalThicknessMm: number | null
  productThicknessMm: number | null
  interiorSurfaceResistance: number | null
  exteriorSurfaceResistance: number | null
  ruleCode: string | null
  ruleName: string | null
  ruleUsage: string | null
  standardName: string | null
  standardClause: string | null
  candidateCount: number
  productLayerCount: number
}

function sumLayerThickness(
  layers: Record<string, unknown>[]
): number | null {
  if (layers.length === 0) {
    return null
  }
  let total = 0
  let counted = 0
  for (const layer of layers) {
    const thicknessM = asNumber(layer.thicknessM)
    const thicknessMm =
      thicknessM != null ? thicknessM * 1000 : asNumber(layer.thicknessMm)
    if (thicknessMm == null) {
      continue
    }
    total += thicknessMm
    counted += 1
  }
  return counted > 0 ? Math.round(total * 100) / 100 : null
}

/**
 * 各层热阻之和 ΣR：从步骤取原始值（`layer_N` / `product_N`），不在前端重算。
 * `includeNonProductLayers=false` 时非产品层没有步骤，此时 ΣR 只含已计入的层。
 */
export function layersResistanceSum(record: ThermalCalcRecord): number | null {
  const steps = (Array.isArray(record.steps) ? record.steps : []).map(asRecord)
  let total = 0
  let counted = 0
  for (const step of steps) {
    if (
      typeof step.key !== 'string' ||
      !/^(?:layer|product)_\d+$/.test(step.key)
    ) {
      continue
    }
    const value = asNumber(step.value) ?? asNumber(step.rounded)
    if (value == null) {
      continue
    }
    total += value
    counted += 1
  }
  return counted > 0 ? total : null
}

export function thermalCalcResultSummary(
  record: ThermalCalcRecord
): ThermalCalcResultSummary {
  const result = asRecord(record.result)
  const rule = asRecord(record.rule)
  const standard = asRecord(record.standard)
  const input = asRecord(record.input)
  const compliant =
    typeof result.compliant === 'boolean' ? result.compliant : null
  const candidates = thermalCalcReferenceCandidates(record)
  const rawLayers = (Array.isArray(record.layers) ? record.layers : []).map(
    asRecord
  )
  const productLayers = rawLayers.filter(
    (layer) => asText(layer.layerType) === 'PRODUCT_LAYER'
  )
  const primary = candidates[0] ?? null
  return {
    candidateCount: candidates.length,
    compliant: compliant ?? primary?.compliant ?? null,
    exteriorSurfaceResistance: asNumber(rule.exteriorSurfaceResistance),
    interiorSurfaceResistance: asNumber(rule.interiorSurfaceResistance),
    kValue:
      asNumber(result.kValueRounded) ??
      asNumber(result.kValue) ??
      primary?.kValue ??
      null,
    layersResistanceSum: layersResistanceSum(record),
    limitKValue: asNumber(result.limitKValue) ?? asNumber(standard.limitKValue),
    mode: record.mode,
    productLayerCount: productLayers.length,
    productResistance:
      asNumber(result.productResistanceRounded) ??
      asNumber(result.productResistance) ??
      primary?.productThermalResistance ??
      null,
    productResistanceScope: asText(result.productResistanceScope),
    productThicknessMm: sumLayerThickness(productLayers),
    ruleCode: asText(rule.code),
    ruleName: asText(rule.name),
    ruleUsage: asText(rule.usage),
    standardClause: asText(standard.clauseRef),
    standardName: asText(standard.basisName) ?? asText(standard.regionName),
    thicknessMm: asNumber(input.thicknessMm) ?? primary?.thicknessMm ?? null,
    totalResistance:
      asNumber(result.totalResistanceRounded) ??
      asNumber(result.totalResistance) ??
      primary?.totalThermalResistance ??
      null,
    totalThicknessMm: sumLayerThickness(rawLayers),
  }
}

/**
 * 厚度标签（口径必须写清楚）：
 * - 整体计算 / 查表：产品厚度；
 * - 逐层计算单产品层：芯材厚度；
 * - 逐层计算多产品层：各子层之和，即产品总厚度。
 */
export function thermalCalcThicknessLabel(
  summary: ThermalCalcResultSummary
): string {
  if (summary.productLayerCount > 1) {
    return `产品总厚度（${summary.productLayerCount} 个子层）`
  }
  return summary.mode === 'LAYERED' ? '芯材厚度' : '产品厚度'
}

/** 产品层热阻标签：只累加产品层行时必须标出口径 */
export function thermalCalcProductResistanceLabel(
  summary: ThermalCalcResultSummary
): string {
  return summary.productResistanceScope === 'PRODUCT_LAYER_ROWS_ONLY'
    ? '产品层热阻 R（仅产品层行）'
    : '产品层热阻 R'
}

/** 产品热阻口径提示：无口径歧义时返回 null */
export function thermalCalcProductResistanceHint(
  summary: ThermalCalcResultSummary
): string | null {
  if (summary.productResistanceScope !== 'PRODUCT_LAYER_ROWS_ONLY') {
    return null
  }
  const total = summary.totalResistance
  const product = summary.productResistance
  if (product == null) {
    return '仅累加构造方案里的产品层行，包覆等子层计入其余构造层，因此该值不等于产品整体热阻。'
  }
  return `仅累加构造方案里的产品层行（${formatThermalNumber(product)}），包覆等子层计入其余构造层，因此该值不等于产品整体热阻；各层之和 ΣR = ${formatThermalNumber(summary.layersResistanceSum)}，总热阻 R₀ = ${formatThermalNumber(total)}。`
}

export interface ThermalCalcEvidence {
  source: string | null
  ref: string | null
  level: string | null
  ruleCode: string | null
  ruleVersion: number | null
  limitVersion: number | null
  candidateCount: number
}

export function thermalCalcEvidence(
  record: ThermalCalcRecord
): ThermalCalcEvidence {
  const rule = asRecord(record.rule)
  const standard = asRecord(record.standard)
  const candidates = thermalCalcReferenceCandidates(record)
  const primary = candidates[0] ?? null
  return {
    candidateCount: candidates.length,
    level:
      primary?.evidenceLevel ??
      asText(standard.evidenceLevel) ??
      asText(rule.evidenceLevel),
    limitVersion: asNumber(standard.version) ?? record.limitVersion,
    ref:
      primary?.evidenceRef ??
      asText(standard.clauseRef) ??
      asText(rule.evidenceRef),
    ruleCode: asText(rule.code),
    ruleVersion: asNumber(rule.version) ?? record.ruleVersion,
    source:
      primary?.evidenceSource ??
      asText(standard.basisName) ??
      asText(rule.evidenceSource),
  }
}

/** 证据编号人话化：Excel 导出的「Sheet1」显示为「工作表 1」 */
export function thermalCalcEvidenceRefText(ref: string | null): string | null {
  if (!ref) {
    return null
  }
  const sheet = /^sheet\s*(\d+)$/i.exec(ref.trim())
  return sheet ? `工作表 ${sheet[1]}` : ref
}

export function thermalCalcEvidenceLabel(
  evidence: ThermalCalcEvidence
): string | null {
  const parts = [evidence.source, thermalCalcEvidenceRefText(evidence.ref)].filter(
    (item): item is string => Boolean(item)
  )
  return parts.length > 0 ? parts.join(' · ') : null
}

/** 参考方案展示名：优先中文名，历史快照没有名称时退回编码 */
export function thermalCalcReferenceDisplayName(
  candidate: ThermalCalcReferenceCandidate
): string {
  return candidate.setName ?? candidate.setCode ?? '—'
}

export interface ThermalCalcLayerRow {
  order: number
  name: string
  layerType: string | null
  layerTypeLabel: string
  thicknessMm: number | null
  lambda: number | null
  correctionFactor: number | null
  rValue: number | null
}

/**
 * 构造层表格行。R 必须按步骤 key 里的层序取，不能按数组下标猜：
 * - 整体计算下产品层步骤 key 是 `product_N`，不在 `layer_*` 里；
 * - `includeNonProductLayers=false` 时非产品层不产生步骤。
 * 没有对应步骤时如实留空，不得用相邻层数值顶替。
 */
export function thermalCalcLayerRows(
  record: ThermalCalcRecord
): ThermalCalcLayerRow[] {
  const rawLayers = (Array.isArray(record.layers) ? record.layers : []).map(
    asRecord
  )
  const steps = (Array.isArray(record.steps) ? record.steps : []).map(asRecord)
  const rByOrder = new Map<number, number | null>()
  for (const step of steps) {
    const matched =
      typeof step.key === 'string'
        ? /^(?:layer|product)_(\d+)$/.exec(step.key)
        : null
    if (!matched) {
      continue
    }
    rByOrder.set(
      Number(matched[1]),
      asNumber(step.rounded) ?? asNumber(step.value)
    )
  }
  return rawLayers
    .map((layer, index) => {
      const order = asNumber(layer.layerOrder) ?? index + 1
      const thicknessM = asNumber(layer.thicknessM)
      const layerType = asText(layer.layerType)
      return {
        correctionFactor: asNumber(layer.correctionFactor),
        lambda: asNumber(layer.lambda),
        layerType,
        layerTypeLabel: layerType
          ? (THERMAL_LAYER_TYPE_LABELS[layerType] ?? layerType)
          : '',
        name: asText(layer.layerName) ?? '未命名构造层',
        order,
        rValue: rByOrder.get(order) ?? null,
        thicknessMm:
          thicknessM != null
            ? Math.round(thicknessM * 1000 * 100) / 100
            : asNumber(layer.thicknessMm),
      }
    })
    .sort((a, b) => a.order - b.order)
}

/** 结果来源类型：查表为「图集参考值」，其余为「系统计算结果」 */
export function thermalCalcSourceLabel(mode: ThermalCalcMode): string {
  return mode === 'REFERENCE_TABLE' ? '图集参考值' : '系统计算结果'
}

export function thermalCalcComplianceLabel(
  compliant: boolean | null
): string {
  if (compliant === true) {
    return '满足要求'
  }
  if (compliant === false) {
    return '不满足要求'
  }
  return '未判定（缺少地区限值）'
}
