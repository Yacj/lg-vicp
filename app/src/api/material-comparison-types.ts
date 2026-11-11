/** 与传统保温材料的对比数据（后端 material_comparison 事件） */
export interface MaterialComparisonThickness {
  targetK: number
  thicknessMm: number | null
  reason: 'OK' | 'NO_LAMBDA' | 'RESISTANCE_NOT_ENOUGH'
}

export interface MaterialComparisonRow {
  materialId: string
  name: string
  /** 型号级别，如 EPS 033 级、岩棉 150kg/m³ */
  level: string | null
  /** 同标准下相对 VICP 的厚度比值，如「7~5 倍」 */
  thicknessRatioVsVicp?: string | null
  combustionGrade: string | null
  thermalConductivity: number | null
  correctionFactor: number | null
  /** 产品管理里登记的可选厚度（mm） */
  thicknessOptionsMm: number[]
  thicknessAtTargets: MaterialComparisonThickness[]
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
}
