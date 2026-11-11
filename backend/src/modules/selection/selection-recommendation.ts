import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";

export type SelectionRecommendationMode = "EQUIVALENT" | "LAYERED";

export interface SelectionRecommendationInput {
  targetK: number;
  comparator: "LT" | "LTE";
  /** 已发布最低厚度。没有规则时用这批评选里该体系最薄的一档，不另造数字。 */
  minThicknessBySystem?: ReadonlyMap<string, number>;
  products?: ReadonlyMap<string, { thicknessOptionsMm: readonly number[]; thermalConductivity: number | null }>;
}

function meetsTarget(kValue: number, targetK: number, comparator: "LT" | "LTE") {
  return comparator === "LT" ? kValue < targetK : kValue <= targetK;
}

function sameThickness(left: number, right: number) {
  return Math.abs(left - right) <= 0.01;
}

function productKey(row: CandidateResult) {
  return `${row.system.id}|${row.catalogProductId ?? row.productSpec.id}`;
}

/**
 * 在已经按算法筛过的候选里，只留 K 达标的最薄一档。
 * 有产品厚度清单时，厚度必须在清单里；两边都有 λ 时必须一致。对不上的不进入已核验推荐。
 * 数字越大的优先推荐越靠前，同一优先级再按厚度从薄到厚。
 */
export function keepThinnestCompliant(rows: readonly CandidateResult[], input: SelectionRecommendationInput): CandidateResult[] {
  const floors = new Map<string, number>();
  for (const row of rows) {
    const current = floors.get(row.system.id);
    const thickness = row.result.thicknessMm;
    if (current == null || thickness < current) floors.set(row.system.id, thickness);
  }
  for (const [systemId, configured] of input.minThicknessBySystem ?? []) floors.set(systemId, configured);

  const eligible = rows.filter(row => {
    const thickness = row.result.thicknessMm;
    const floor = floors.get(row.system.id);
    if (floor != null && thickness + 0.01 < floor) return false;
    if (!meetsTarget(row.result.kValue, input.targetK, input.comparator)) return false;
    const product = row.catalogProductId ? input.products?.get(row.catalogProductId) : undefined;
    if (product && product.thicknessOptionsMm.length > 0
      && !product.thicknessOptionsMm.some(item => sameThickness(item, thickness))) return false;
    return true;
  });

  /**
   * 同一规格在多个构造下 K 不同（基层墙体不一样）。若不同规格各自落到不同构造，
   * 就会出现「越厚 K 反而越大」的假象。这里先锁定在这批候选里出现最多的构造作为基准，
   * 逐规格优先取基准构造那一行，取不到才退回其他构造。
   */
  // 基准构造取「最不利」（同批里平均 K 最高）的那个：宁可给客户偏保守的数值，
  // 也不能用基层条件更好、K 更低的构造去代表他。
  // 每个体系各自选基准构造：多体系一起查时，不能用一个体系的构造去过滤另一个体系
  const schemeK = new Map<string, Map<string, { sum: number, count: number }>>();
  for (const row of eligible) {
    const perSystem = schemeK.get(row.system.id) ?? new Map<string, { sum: number, count: number }>();
    const entry = perSystem.get(row.scheme.id) ?? { sum: 0, count: 0 };
    perSystem.set(row.scheme.id, { sum: entry.sum + row.result.kValue, count: entry.count + 1 });
    schemeK.set(row.system.id, perSystem);
  }
  // 先保证「覆盖最全」，再在覆盖面相同者里取 K 最高的（最不利）：
  // 覆盖不全的构造会让个别规格回落到别的构造，K 曲线又会出现凸起。
  const baselineBySystem = new Map<string, string>();
  for (const [systemId, schemes] of schemeK) {
    const pick = [...schemes.entries()]
      .map(([id, value]) => ({ id, avg: value.sum / value.count, count: value.count }))
      .sort((left, right) => right.count - left.count || right.avg - left.avg)[0];
    if (pick) baselineBySystem.set(systemId, pick.id);
  }

  const thinnest = new Map<string, CandidateResult>();
  // 只保留基准构造的行：同一条表里不同构造的 K 不能混排，否则客户会看到越厚越差
  const onBaseline = eligible.filter(row => {
    const base = baselineBySystem.get(row.system.id);
    return !base || row.scheme.id === base;
  });
  for (const row of onBaseline.length ? onBaseline : eligible) {
    const key = productKey(row);
    const previous = thinnest.get(key);
    if (!previous) {
      thinnest.set(key, row);
      continue;
    }
    const base = baselineBySystem.get(row.system.id);
    const rowIsBaseline = base == null || row.scheme.id === base;
    const previousIsBaseline = base == null || previous.scheme.id === base;
    if (rowIsBaseline !== previousIsBaseline) {
      if (rowIsBaseline) thinnest.set(key, row);
      continue;
    }
    if (row.result.thicknessMm < previous.result.thicknessMm) thinnest.set(key, row);
  }

  return [...thinnest.values()].sort((left, right) => {
    const leftPriority = left.recommendPriority;
    const rightPriority = right.recommendPriority;
    if (leftPriority == null && rightPriority != null) return 1;
    if (leftPriority != null && rightPriority == null) return -1;
    if (leftPriority != null && rightPriority != null && leftPriority !== rightPriority) return rightPriority - leftPriority;
    if (left.result.thicknessMm !== right.result.thicknessMm) return left.result.thicknessMm - right.result.thicknessMm;
    return left.candidateId.localeCompare(right.candidateId);
  });
}

export const layeredFallbackNote = "这套体系没有分层选用表，已改用当量计算。";
