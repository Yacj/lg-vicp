import { describe, expect, it } from "vitest";
import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";
import { keepThinnestCompliant } from "./selection-recommendation.js";

function row(
  partial: Omit<Partial<CandidateResult>, "scheme"> & {
    candidateId: string;
    thicknessMm: number;
    kValue: number;
    /** 构造编号；平局排序要按它定序 */
    schemeCode?: string;
  }
): CandidateResult {
  return {
    candidateId: partial.candidateId,
    recommendPriority: partial.recommendPriority,
    calculationMode: partial.calculationMode,
    matchType: "EXACT",
    neighborGap: null,
    matchedConditions: [],
    unmatchedConditions: [],
    missingConditions: [],
    scheme: { id: "scheme", code: partial.schemeCode ?? "A", version: 1, substrateMaterial: "混凝土", substrateThickness: 200, atlasPage: null },
    system: { id: partial.system?.id ?? "system", code: null, name: "薄抹灰" },
    productSpec: { id: partial.productSpec?.id ?? "spec", specCode: "S", specVersion: 1, specClass: "I" },
    set: { id: "set", code: "SET", version: 1, priority: 0, buildingTypes: [] },
    result: { thicknessMm: partial.thicknessMm, kValue: partial.kValue, productThermalResistance: 1, totalThermalResistance: 2 },
    evidence: { source: "知识库", ref: "页" },
    catalogProductId: partial.catalogProductId
  };
}

describe("选型推荐收口", () => {
  it("同一产品只留 K 不超过目标的最薄档，优先级数字大的排前面", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "thick", thicknessMm: 30, kValue: 0.22, recommendPriority: 1, catalogProductId: "p1" }),
      row({ candidateId: "thin", thicknessMm: 20, kValue: 0.28, recommendPriority: 1, catalogProductId: "p1" }),
      row({ candidateId: "over", thicknessMm: 15, kValue: 0.35, recommendPriority: 9, catalogProductId: "p1" }),
      row({ candidateId: "other", thicknessMm: 25, kValue: 0.24, recommendPriority: 4, catalogProductId: "p2" })
    ], { targetK: 0.3, comparator: "LTE" });
    expect(kept.map(item => item.candidateId)).toEqual(["other", "thin"]);
  });

  it("低于最低厚度或产品没有这一档厚度的不进入已核验推荐", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "too-thin", thicknessMm: 15, kValue: 0.29, catalogProductId: "p1" }),
      row({ candidateId: "ok", thicknessMm: 25, kValue: 0.24, catalogProductId: "p1" }),
      row({ candidateId: "missing-spec", thicknessMm: 20, kValue: 0.26, catalogProductId: "p2" })
    ], {
      targetK: 0.3,
      comparator: "LTE",
      minThicknessBySystem: new Map([["system", 18]]),
      products: new Map([
        ["p1", { thicknessOptionsMm: [25, 30], thermalConductivity: 0.005 }],
        ["p2", { thicknessOptionsMm: [30], thermalConductivity: null }]
      ])
    });
    expect(kept.map(item => item.candidateId)).toEqual(["ok"]);
  });

  /**
   * 客户反馈：同样参数下优先构造应是 D1-1，不是 D2-1。
   * 两套体系 20mm 档的 K 都是 0.159，平局必须按图集构造编号定序，
   * 不能靠 candidateId（uuid）随机决定谁代表方案。
   */
  it("同 K 同厚时按构造编号自然序，D1-1 排在 D2-1 之前", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "d2", thicknessMm: 20, kValue: 0.159, catalogProductId: "p2", schemeCode: "外墙D2-1", system: { id: "sys2", code: null, name: "Ⅱ型复合外模板" } }),
      row({ candidateId: "d1", thicknessMm: 20, kValue: 0.159, catalogProductId: "p1", schemeCode: "外墙D1-1", system: { id: "sys1", code: null, name: "I型复合外模板" } })
    ], { targetK: 0.21, comparator: "LTE" });
    expect(kept.map(item => item.candidateId)).toEqual(["d1", "d2"]);
  });

  /** 自然序不是字符串序：A1-2 必须排在 A1-10 前面 */
  it("构造编号按数字自然序，A1-2 在 A1-10 之前", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "a10", thicknessMm: 20, kValue: 0.159, catalogProductId: "p1", schemeCode: "外墙A1-10" }),
      row({ candidateId: "a2", thicknessMm: 20, kValue: 0.159, catalogProductId: "p2", schemeCode: "外墙A1-2" })
    ], { targetK: 0.21, comparator: "LTE" });
    expect(kept.map(item => item.candidateId)).toEqual(["a2", "a10"]);
  });

  /**
   * 客户反馈：K 达标不等于厚度达标。
   * 「K≤0.2，保温层厚度要大于 80mm」时，只按 K 筛会给出 30mm，
   * 客户连说三遍要求都没改变结果。
   */
  it("客户要求厚度 >80mm 时，K 达标的 30mm 档不能被推荐", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "t30", thicknessMm: 30, kValue: 0.197, catalogProductId: "p1" }),
      row({ candidateId: "t50", thicknessMm: 50, kValue: 0.121, catalogProductId: "p1" })
    ], {
      targetK: 0.2,
      comparator: "LTE",
      customerThickness: { minMm: 80, minExclusive: true, maxMm: null, maxExclusive: false }
    });
    expect(kept).toEqual([]);
  });

  /**
   * 客户说的「厚度」是保温板成品厚度，不是档位里的芯材厚度。
   * row() 默认系统名是「薄抹灰」，固定层 10mm，所以 30mm 档对应板厚 40mm——
   * 正好满足「≥40mm」，且比 50mm 档薄，应当被选中。
   * 2026-11-30 之前这里按芯材比（30 < 40 被排除），是错的。
   */
  it("厚度约束按保温板成品厚度判定，取最薄的达标档", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "t30", thicknessMm: 30, kValue: 0.197, catalogProductId: "p1" }),
      row({ candidateId: "t50", thicknessMm: 50, kValue: 0.121, catalogProductId: "p1" })
    ], {
      targetK: 0.2,
      comparator: "LTE",
      customerThickness: { minMm: 40, minExclusive: false, maxMm: null, maxExclusive: false },
      mode: "LAYERED"
    });
    // 分层档 30 芯材 → 板厚 40，满足；50 芯材 → 板厚 60，更厚，不选
    expect(kept.map(item => item.candidateId)).toEqual(["t30"]);
  });

  /** 板厚不够的档必须被排除：20 芯材 → 板厚 30 < 40 */
  it("保温板成品厚度不足的档被排除", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "t20", thicknessMm: 20, kValue: 0.19, catalogProductId: "p1" }),
      row({ candidateId: "t30", thicknessMm: 30, kValue: 0.197, catalogProductId: "p1" })
    ], {
      targetK: 0.2,
      comparator: "LTE",
      customerThickness: { minMm: 40, minExclusive: false, maxMm: null, maxExclusive: false },
      mode: "LAYERED"
    });
    expect(kept.map(item => item.candidateId)).toEqual(["t30"]);
  });

  /**
   * 双约束：板厚 ≥40 且芯材 ≥10。
   * 板厚够但芯材不够的档要单独再卡一道——外模板固定层厚，板厚 40 时芯材可能只有 15。
   */
  it("芯材单独设限时，两个下限都要满足", () => {
    const kept = keepThinnestCompliant([
      row({ candidateId: "t30", thicknessMm: 30, kValue: 0.197, catalogProductId: "p1" })
    ], {
      targetK: 0.2,
      comparator: "LTE",
      customerThickness: {
        minMm: 40, minExclusive: false, maxMm: null, maxExclusive: false,
        core: { minMm: 40, minExclusive: false, maxMm: null, maxExclusive: false }
      }
    });
    // 板厚 40 够，但芯材只有 30 < 40，被芯材约束挡掉
    expect(kept).toEqual([]);
  });
});
