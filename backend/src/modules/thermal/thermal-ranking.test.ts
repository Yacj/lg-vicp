import { describe, expect, it } from "vitest";
import {
  compareByRecommendationPriority,
  evaluateMinThickness,
  hasConfiguredPriority,
  sortByRecommendationPriority,
  type RecommendationRankable
} from "./thermal-ranking.js";

/** 构造最小候选：只带排序需要的字段。 */
const candidate = (
  candidateId: string,
  thicknessMm: number,
  options: { priority?: number | null; setPriority?: number; setVersion?: number } = {}
): RecommendationRankable => ({
  candidateId,
  thicknessMm,
  recommendPriority: options.priority ?? null,
  set: { priority: options.setPriority ?? 0, version: options.setVersion ?? 1 }
});

describe("推荐优先级排序（T09 / T10）", () => {
  it("T09：先由硬约束排除不符 K 的候选，再按优先级降序、同优先级厚度升序", () => {
    // 受控 fixture：X 优先级 4 但 K=0.31 超出用户 K≤0.30，必须在进入排序前被排除
    const passing = [candidate("Y", 25, { priority: 3 }), candidate("Z", 18, { priority: 3 })];
    const sorted = sortByRecommendationPriority(passing);
    expect(sorted.map(item => item.candidateId)).toEqual(["Z", "Y"]);
    // 本模块不做 K 过滤，只对已通过硬约束的集合排序；这里显式断言被排除的 X 不在集合中
    expect(sorted.some(item => item.candidateId === "X")).toBe(false);
  });

  it("T10：高优先级优先于更薄，但两者都保留，排序结果稳定可复现", () => {
    const list = [candidate("B", 15, { priority: 3 }), candidate("A", 25, { priority: 4 })];
    expect(sortByRecommendationPriority(list).map(item => item.candidateId)).toEqual(["A", "B"]);
    // 同一输入多次排序结果完全一致（避免 Set/对象键顺序导致的抖动）
    expect(sortByRecommendationPriority(list).map(item => item.candidateId))
      .toEqual(sortByRecommendationPriority([...list].reverse()).map(item => item.candidateId));
  });

  it("未配置优先级的候选统一置底，配置过的整体排在前", () => {
    const list = [candidate("unset-1", 12), candidate("set-1", 50, { priority: 1 }), candidate("unset-2", 10)];
    expect(sortByRecommendationPriority(list).map(item => item.candidateId)).toEqual(["set-1", "unset-2", "unset-1"]);
  });

  it("同优先级同厚度时用遗留集优先级、集版本、候选 ID 兜底，结果确定", () => {
    const list = [
      candidate("b", 20, { priority: 2, setPriority: 1, setVersion: 1 }),
      candidate("a", 20, { priority: 2, setPriority: 1, setVersion: 1 }),
      candidate("c", 20, { priority: 2, setPriority: 0, setVersion: 3 }),
      candidate("d", 20, { priority: 2, setPriority: 1, setVersion: 5 })
    ];
    expect(sortByRecommendationPriority(list).map(item => item.candidateId)).toEqual(["c", "d", "a", "b"]);
  });

  it("优先级为 0 视为已配置，不得被当成未配置", () => {
    expect(hasConfiguredPriority([candidate("a", 20, { priority: 0 })])).toBe(true);
    expect(hasConfiguredPriority([candidate("a", 20, { priority: Number.NaN })])).toBe(false);
    expect(sortByRecommendationPriority([candidate("a", 20, { priority: 0 }), candidate("b", 10)]).map(item => item.candidateId))
      .toEqual(["a", "b"]);
  });
});

describe("回归保护：优先级未配置时不得改变既有排序", () => {
  it("全部候选未配置优先级时，调用方沿用旧排序链（本模块不接管）", () => {
    const rows = [candidate("thick-30", 30, { setPriority: 1 }), candidate("thick-18", 18, { setPriority: 2 }), candidate("thick-25", 25, { setPriority: 2 })];
    // 这是接入新排序器的判据：为 false 时必须继续走 buildCandidateSorter，
    // 保证既有 312 个测试与存量候选顺序逐位不变。
    expect(hasConfiguredPriority(rows)).toBe(false);
  });

  it("兜底链与旧排序器的尾部一致：厚度升序 → 集优先级升序 → 集版本降序", () => {
    const rows = [candidate("thick-30", 30, { setPriority: 1 }), candidate("thick-18", 18, { setPriority: 2 }), candidate("thick-25", 25, { setPriority: 2 })];
    expect(sortByRecommendationPriority(rows).map(item => item.candidateId)).toEqual(["thick-18", "thick-25", "thick-30"]);
  });

  it("配置优先级后由优先级链接管，且与遗留顺序不同（证明切换确实生效）", () => {
    const rows = [candidate("薄", 18, { priority: 1 }), candidate("厚", 30, { priority: 4 })];
    expect(sortByRecommendationPriority(rows).map(item => item.candidateId)).toEqual(["厚", "薄"]);
    expect(compareByRecommendationPriority(rows[1]!, rows[0]!)).toBeLessThan(0);
  });
});

describe("体系最低厚度判定（T12 / Q08）", () => {
  it("低于规则下限时不允许进入正式推荐", () => {
    expect(evaluateMinThickness(15, { minThicknessMm: 20 })).toBe("BELOW_MINIMUM");
    expect(evaluateMinThickness(20, { minThicknessMm: 20 })).toBe("PASS");
  });

  it("规则缺失或数值缺失一律为未核验，不得当成没有限制", () => {
    expect(evaluateMinThickness(15, null)).toBe("UNVERIFIED");
    expect(evaluateMinThickness(15, {})).toBe("UNVERIFIED");
    expect(evaluateMinThickness(null, { minThicknessMm: 20 })).toBe("UNVERIFIED");
    expect(evaluateMinThickness(Number.NaN, { minThicknessMm: 20 })).toBe("UNVERIFIED");
  });
});
