import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";
import { compareSchemeCode } from "../../shared/scheme-code-order.js";
import { plateThicknessFor } from "../../shared/insulation-plate.js";
import { withinOneBound, type ParsedThicknessBound } from "./selection-thickness-parse.js";
import { displayThickness } from "../../shared/insulation-plate.js";

export type SelectionRecommendationMode = "EQUIVALENT" | "LAYERED";

export interface SelectionRecommendationInput {
  targetK: number;
  comparator: "LT" | "LTE";
  /** 已发布最低厚度。没有规则时用这批评选里该体系最薄的一档，不另造数字。 */
  minThicknessBySystem?: ReadonlyMap<string, number>;
  /**
   * 客户自己提的厚度约束（「保温层厚度要大于 80mm」）。
   * 与 targetK 是两个独立条件：K 达标但厚度不够的档位不能作为推荐。
   */
  customerThickness?: ParsedThicknessBound | null;
  /**
   * 当前计算口径。客户说的「保温层厚度」在两种口径下指的不是同一个东西：
   *   当量 → 保温板成品厚度（芯材 + 包覆浆料等固定层）
   *   分层 → 真空绝热板厚度（就是档位里的芯材）
   * 不换算就直接拿档位厚度去比，会出现「要求 >50mm 却说达不到，而实际最厚 75mm」这种自相矛盾。
   */
  mode?: SelectionRecommendationMode;
  /**
   * 客户标准表指定的默认构造（systemId → schemeId）。
   * 有就优先用它代表这个体系，不再按「最不利构造」自己挑。
   */
  defaultSchemeBySystem?: ReadonlyMap<string, string>;
  products?: ReadonlyMap<string, { thicknessOptionsMm: readonly number[]; thermalConductivity: number | null }>;
}

function meetsTarget(kValue: number, targetK: number, comparator: "LT" | "LTE") {
  return comparator === "LT" ? kValue < targetK : kValue <= targetK;
}

/** 供上层区分「K 不达标」和「厚度不达标」两种无解，提示文案完全不同 */
export function meetsTargetK(kValue: number, targetK: number, comparator: "LT" | "LTE") {
  return meetsTarget(kValue, targetK, comparator);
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
  /**
   * 没配规则时用「这批评选里该体系最薄的一档」兜底，不另造数字。
   * 一旦配了规则（客户文档的「保温板最小厚度（当量）/ 真空绝热板最小厚度（分层）」），
   * 就以规则为准——这两种值的**口径不同**：
   *   EQUIVALENT 规则 = 保温板成品厚度（如薄抹灰 15mm）
   *   LAYERED   规则 = 真空绝热板厚度（如薄抹灰 5mm）
   * 所以比较时必须换成同一个对象，否则当量口径会拿 10mm 芯材去比 15mm 板厚下限而误杀。
   */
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
    if (floor != null) {
      /**
       * 规则值按口径给出的对象换算后再比：
       * 当量规则管的是保温板成品厚度，分层规则管的是真空绝热板厚度。
       */
      const plate = plateThicknessFor(String(row.system.name ?? ""), thickness);
      const compareMm = input.mode === "LAYERED" ? thickness : (plate.verified ? plate.plateMm : thickness);
      if (compareMm + 0.01 < floor) return false;
    }
    if (!meetsTarget(row.result.kValue, input.targetK, input.comparator)) return false;
    /**
     * 客户提的厚度要求要过，而且可能**两条**同时存在：
     *   ① 「保温板厚度不小于 40mm」→ 卡保温板成品厚度（芯材 + 包覆浆料）
     *   ② 「真空绝热板厚度不小于 10mm」→ 卡芯材本身
     * 外模板 Ⅰ 型固定层 25mm，板厚 40mm 时芯材只有 15mm，
     * 所以只按板厚筛会把芯材 10mm 的档漏进来，必须分开卡。
     *
     * 顺带修掉一个老问题：以前当量口径拿芯材去比客户的板厚要求，
     * 客户说「>50mm」会被 50mm 芯材（板厚 75mm）误杀。
     */
    const bound = input.customerThickness;
    if (bound) {
      /**
       * 当量档的厚度本身就是板厚；分层档才是芯材，要加固定层。
       * 2026-11-30 中午修：之前两种口径都换算，当量档被多加了一次浆料。
       */
      const shown = displayThickness(String(row.system.name ?? ""), thickness, input.mode);
      if (!withinOneBound(shown, bound)) return false;
      if (bound.core && !withinOneBound(thickness, bound.core)) return false;
    }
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
    /**
     * 客户标准表点名了默认构造（如 I 型薄抹灰用 外墙A1-1）就用它。
     * 以前一律取「覆盖最全 + K 最高」的最不利构造，结果给的是 A1-4，
     * 和客户表里的默认构造对不上，客户会以为数据取错了。
     */
    const preferred = input.defaultSchemeBySystem?.get(systemId);
    if (preferred && schemes.has(preferred)) {
      baselineBySystem.set(systemId, preferred);
      continue;
    }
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

  /**
   * 出候选前把分层档换成**保温板成品厚度**（芯材 + 包覆浆料）。
   * 下游（表格、对话、报告）拿到的统一是「这块板有多厚」。
   * 当量档本身就是成品厚度，不动。
   */
  const picked = [...thinnest.values()].map(row => {
    if (input.mode !== "LAYERED") return row;
    const shown = displayThickness(String(row.system.name ?? ""), row.result.thicknessMm, "LAYERED");
    if (shown === row.result.thicknessMm) return row;
    /**
     * 展示用厚度换成成品板厚，但**原始芯材厚度必须留着**：
     * 历史候选恢复时 `referenceRowsStillCurrent` 会拿候选厚度跟库里那一行比，
     * 库里存的是芯材（10mm），换算成 20mm 就对不上，被判「来源已变」整批作废——
     * 表现就是分层对话刷新后没有推荐表格（当量档不换算，所以正常）。
     */
    return { ...row, result: { ...row.result, thicknessMm: shown, sourceThicknessMm: row.result.thicknessMm } };
  });

  return picked.sort((left, right) => {
    const leftPriority = left.recommendPriority;
    const rightPriority = right.recommendPriority;
    if (leftPriority == null && rightPriority != null) return 1;
    if (leftPriority != null && rightPriority == null) return -1;
    if (leftPriority != null && rightPriority != null && leftPriority !== rightPriority) return rightPriority - leftPriority;
    if (left.result.thicknessMm !== right.result.thicknessMm) return left.result.thicknessMm - right.result.thicknessMm;
    /**
     * 同 K 同厚时按图集构造编号自然序定序（D1-1 在 D2-1 之前）。
     * 以前这里用 candidateId（uuid）兜底，等于随机：
     * 客户要 K≤0.21，D1-1 与 D2-1 的 20mm 档都是 0.159，
     * 谁先进 Map 谁就代表整个方案，出现过本应优先的 D1-1 被 D2-1 顶掉。
     */
    const bySchemeCode = compareSchemeCode(left.scheme.code ?? "", right.scheme.code ?? "");
    if (bySchemeCode !== 0) return bySchemeCode;
    return left.candidateId.localeCompare(right.candidateId);
  });
}

/**
 * 该体系图集只给了当量口径、没有分层厚度时用这条说明。
 * 不再自动改用当量：两套口径的厚度不是同一个东西（真空板 vs 保温板成品），
 * 混着报会让客户拿着分层报告去对当量数据。
 */
export const layeredFallbackNote = "这套体系图集没有分层厚度数据，只有当量口径的档位。";
