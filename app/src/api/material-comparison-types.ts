/** 与传统保温材料的对比数据（后端 material_comparison 事件） */
export interface MaterialComparisonThickness {
  targetK: number
  /** 区间下限；单一倍数时就是最终值 */
  thicknessMm: number | null
  /** 区间上限：热固复合这类倍数本身是区间的材料才有 */
  thicknessMaxMm?: number | null
  reason: 'OK' | 'NO_LAMBDA' | 'RESISTANCE_NOT_ENOUGH'
}

export interface MaterialComparisonRow {
  materialId: string
  name: string
  /** 型号级别，如 EPS 033 级、岩棉 150kg/m³ */
  level: string | null
  /** 同标准下相对 VICP 的厚度比值，如「7×H05」 */
  thicknessRatioVsVicp?: string | null
  /** 厚度代号 H2…H6 */
  thicknessCode?: string | null
  combustionGrade: string | null
  thermalConductivity: number | null
  correctionFactor: number | null
  /** 产品管理里登记的可选厚度（mm） */
  thicknessOptionsMm: number[]
  thicknessAtTargets: MaterialComparisonThickness[]
}

/** 多套体系时，每套各一份完整对比（材料厚度按各自基准热阻算） */
export interface MaterialComparisonVariant {
  vicp: NonNullable<MaterialComparisonPayload['vicp']>
  fixedResistance: number
  fixedResistanceBasis?: 'FROM_CANDIDATE' | 'SURFACE_PLUS_SUBSTRATE' | 'SURFACE_ONLY' | null
  materials: MaterialComparisonRow[]
  notes: string[]
}

export interface MaterialComparisonPayload {
  targetK: number
  fixedResistance: number
  targets: number[]
  vicp: {
    name: string
    thicknessMm: number
    kValue: number
    lambda: number | null
    correctionFactor: number | null
    combustionGrade: string | null
    /** 各目标 K 下这套系统所需厚度（按 λ 反算） */
    thicknessAtTargets?: MaterialComparisonThickness[]
  } | null
  materials: MaterialComparisonRow[]
  notes: string[]
  /** 客户选了几套体系就有几份；顶层 vicp/materials 仍是第一套，供老客户端使用 */
  variants?: MaterialComparisonVariant[]
}
