import { describe, expect, it } from "vitest";
import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";
import { keepThinnestCompliant } from "./selection-recommendation.js";

function row(partial: Partial<CandidateResult> & { candidateId: string; thicknessMm: number; kValue: number }): CandidateResult {
  return {
    candidateId: partial.candidateId,
    recommendPriority: partial.recommendPriority,
    calculationMode: partial.calculationMode,
    matchType: "EXACT",
    neighborGap: null,
    matchedConditions: [],
    unmatchedConditions: [],
    missingConditions: [],
    scheme: { id: "scheme", code: "A", version: 1, substrateMaterial: "混凝土", substrateThickness: 200, atlasPage: null },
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
});
