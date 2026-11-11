/**
 * 传统保温材料的对标参数（固定 5 种，来源：VICP板与传统保温材料对比表.xlsx）。
 *
 * 不再从产品库读取：产品库里的"传统材料"是各厂家登记的，参数口径不统一，
 * 和客户手里的对比表对不上，反而容易被质疑。这里口径唯一、可追溯。
 * 厚度比值用于文案说明，不参与计算——计算仍按导热系数与修正系数逐项算。
 */
export interface TraditionalMaterialBaseline {
  id: string
  name: string
  level: string | null
  /** 导热系数 W/(m·K)，取对比表给出的代表值 */
  thermalConductivity: number
  /** 修正系数，对比表未给出的按 1.0 */
  correctionFactor: number
  combustionGrade: string
  /** 同一节能标准下相对 VICP 的厚度比值（仅用于文案） */
  thicknessRatioVsVicp: string
}

export const TRADITIONAL_MATERIALS: TraditionalMaterialBaseline[] = [
  { id: "trad-rock-wool", name: "岩棉板", level: "≤0.040", thermalConductivity: 0.04, correctionFactor: 1, combustionGrade: "A2", thicknessRatioVsVicp: "7~5 倍" },
  { id: "trad-g-phenolic", name: "热固复合聚苯板（G型）", level: "0.050~0.060", thermalConductivity: 0.055, correctionFactor: 1, combustionGrade: "A2", thicknessRatioVsVicp: "10~6 倍" },
  { id: "trad-geps", name: "石墨模塑聚苯板（GEPS）", level: "≤0.033", thermalConductivity: 0.033, correctionFactor: 1, combustionGrade: "B1", thicknessRatioVsVicp: "6~4 倍" },
  { id: "trad-xps", name: "挤塑聚苯板（XPS）", level: "≤0.030", thermalConductivity: 0.03, correctionFactor: 1, combustionGrade: "B1", thicknessRatioVsVicp: "5~4 倍" },
  { id: "trad-pu", name: "硬泡聚氨酯保温板", level: "≤0.024", thermalConductivity: 0.024, correctionFactor: 1, combustionGrade: "B1", thicknessRatioVsVicp: "4~3 倍" },
]

/** VICP 复合保温板的对标基准（导热系数按对比表） */
export const VICP_BASELINE = {
  thermalConductivity: 0.005,
  combustionGrade: "A2"
}
