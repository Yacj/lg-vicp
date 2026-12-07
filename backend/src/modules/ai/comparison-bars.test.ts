import "dotenv/config";
import { describe, expect, it } from "vitest";
import { groupCandidateBars } from "./comparison-bars.js";

/**
 * 线上事故：客户选了两套体系，对比表里只有一套。
 * 原因是候选档位按「档」排（两套 × 多档），代码直接取第一条。
 * 这里锁住「每个体系一个代表档」的规则。
 */
describe("对比表按体系取代表档位", () => {
  const candidates = [
    { candidateId: "a1", systemId: "sys-a", systemName: "A型", thicknessMm: 60, kValue: 0.19 },
    { candidateId: "a2", systemId: "sys-a", systemName: "A型", thicknessMm: 60, kValue: 0.17 },
    { candidateId: "a3", systemId: "sys-a", systemName: "A型", thicknessMm: 70, kValue: 0.16 },
    { candidateId: "b1", systemId: "sys-b", systemName: "B型", thicknessMm: 80, kValue: 0.14 },
    { candidateId: "b2", systemId: "sys-b", systemName: "B型", thicknessMm: 60, kValue: 0.2 },
  ];

  it("两套体系各取一个代表档，不会只剩一套", () => {
    const bars = groupCandidateBars(candidates);
    expect(bars).toHaveLength(2);
    expect(bars.map(bar => bar.systemId)).toEqual(["sys-a", "sys-b"]);
  });

  it("同体系取最薄达标档；厚度相同取 K 更低的", () => {
    const bars = groupCandidateBars(candidates);
    // A 型 60mm 有两档，取 K 更低的 a2；B 型取更薄的 b2
    expect(bars[0]!.candidateId).toBe("a2");
    expect(bars[1]!.candidateId).toBe("b2");
  });

  it("客户已选定档位时优先用选定的那个", () => {
    const bars = groupCandidateBars(candidates, "a3");
    expect(bars[0]!.candidateId).toBe("a3");
    expect(bars[1]!.candidateId).toBe("b2");
  });

  it("没有体系标识的候选不参与，避免把不相干档位拼成一套", () => {
    const bars = groupCandidateBars([...candidates, { candidateId: "x", thicknessMm: 30, kValue: 0.3 }]);
    expect(bars).toHaveLength(2);
  });
});
