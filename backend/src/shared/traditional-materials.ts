/**
 * 传统保温材料的对标参数（固定 5 种，来源：VICP板与传统保温材料对比表.xlsx 的 Sheet1）。
 *
 * 口径（Sheet1 为准）：
 * - 导热系数、厚度代号（H05/H08、H2…H6）、防火等级照抄表内；
 * - 厚度换算用表里的「同一节能标准下所用材料厚度比值」，不再自己用 λ 反算——
 *   客户核对的正是这张表，系统另算一套只会对不上号；
 * - 表脚注明：VICP 修正系数 1.25，其它保温材料 1.1，倍数已按两者折算。
 */
export interface RatioRange {
  min: number
  max: number
}

export interface TraditionalMaterialBaseline {
  id: string
  name: string
  /** 表内「导热系数」原文（含 ≤ / 区间），用于表头展示 */
  level: string
  /** 厚度代号 H2…H6 */
  thicknessCode: string
  /** 导热系数 W/(m·K)，区间取上限（保守），仅作展示与兜底 */
  thermalConductivity: number
  /** 修正系数：Sheet1 脚注「其它保温材料 1.1」 */
  correctionFactor: number
  combustionGrade: string
  /** 相对 VICP H05（λ≤0.005）档的厚度倍数 */
  ratioH05: RatioRange
  /** 相对 VICP H08（λ≤0.008）档的厚度倍数 */
  ratioH08: RatioRange
  /** 兼容字段：文案里给客户看的比值写法 */
  thicknessRatioVsVicp: string
}

export const TRADITIONAL_MATERIALS: TraditionalMaterialBaseline[] = [
  {
    id: "trad-rock-wool", name: "岩棉板", level: "≤0.040", thicknessCode: "H2",
    thermalConductivity: 0.04, correctionFactor: 1.1, combustionGrade: "A2",
    ratioH05: { min: 7, max: 7 }, ratioH08: { min: 4.4, max: 4.4 },
    thicknessRatioVsVicp: "7×H05"
  },
  {
    id: "trad-g-phenolic", name: "热固复合聚苯板（G型）", level: "0.050~0.060", thicknessCode: "H3",
    thermalConductivity: 0.06, correctionFactor: 1.1, combustionGrade: "A2",
    ratioH05: { min: 8.8, max: 10.6 }, ratioH08: { min: 5.5, max: 6.6 },
    thicknessRatioVsVicp: "(8.8∽10.6)×H05"
  },
  {
    id: "trad-geps", name: "石墨模塑聚苯板（GEPS）", level: "≤0.033", thicknessCode: "H4",
    thermalConductivity: 0.033, correctionFactor: 1.1, combustionGrade: "B1",
    ratioH05: { min: 5.8, max: 5.8 }, ratioH08: { min: 3.6, max: 3.6 },
    thicknessRatioVsVicp: "5.8×H05"
  },
  {
    id: "trad-xps", name: "挤塑聚苯板（XPS）", level: "≤0.030", thicknessCode: "H5",
    thermalConductivity: 0.03, correctionFactor: 1.1, combustionGrade: "B1",
    ratioH05: { min: 5.2, max: 5.2 }, ratioH08: { min: 3.3, max: 3.3 },
    thicknessRatioVsVicp: "5.2×H05"
  },
  {
    id: "trad-pu", name: "硬泡聚氨酯保温板", level: "≤0.024", thicknessCode: "H6",
    thermalConductivity: 0.024, correctionFactor: 1.1, combustionGrade: "B1",
    ratioH05: { min: 4.2, max: 4.2 }, ratioH08: { min: 2.6, max: 2.6 },
    thicknessRatioVsVicp: "4.2×H05"
  },
]

/** VICP 复合保温板的对标基准（Sheet1：两档 λ，修正系数 1.25） */
export const VICP_BASELINE = {
  thermalConductivity: 0.005,
  /** 第二档（H08），推荐档实测 λ 落在这附近时切换倍数表 */
  thermalConductivityH08: 0.008,
  correctionFactor: 1.25,
  combustionGrade: "A2",
  codeH05: "H05",
  codeH08: "H08"
}

const MATERIAL_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: "trad-rock-wool", pattern: /岩棉/ },
  { id: "trad-g-phenolic", pattern: /热固/ },
  { id: "trad-geps", pattern: /石墨|GEPS/i },
  { id: "trad-xps", pattern: /挤塑|XPS/i },
  { id: "trad-pu", pattern: /聚氨酯|PU/i }
];

/**
 * 客户点名对比某种或某几种材料时（如「和岩棉对比下」「看看岩棉 热固对比数据」），
 * 只保留被点名的材料；未点名具体材料（如「材料对比」「和传统材料对比」）时返回全部 5 种。
 */
export function filterTraditionalMaterialsByMessage<T extends { id: string; name: string }>(
  materials: readonly T[],
  message: string
): T[] {
  const text = String(message ?? "");
  const matchedIds = new Set(
    MATERIAL_PATTERNS.filter(item => item.pattern.test(text)).map(item => item.id)
  );
  if (!matchedIds.size) return [...materials];
  const filtered = materials.filter(item => matchedIds.has(item.id));
  return filtered.length ? filtered : [...materials];
}
