import { describe, expect, it } from "vitest";
import { fitTierPoints } from "./client-thermal-estimate.service.js";

/**
 * 换算口径：1/K = R基准 + δ/λ。
 * 这组用例锁住「按图集档位换算」的数学，避免以后有人改成直接按厚度线性插值 K
 * （K 与厚度是双曲线关系，直线插值在两端会明显偏）。
 */
describe("按图集档位换算传热系数", () => {
  const tiers = [
    { thicknessMm: 25, kValue: 0.232 },
    { thicknessMm: 30, kValue: 0.196 },
    { thicknessMm: 35, kValue: 0.169 },
    { thicknessMm: 40, kValue: 0.149 },
    { thicknessMm: 45, kValue: 0.133 },
    { thicknessMm: 50, kValue: 0.12 }
  ];

  it("拟合出的等效导热系数与基准热阻符合物理量级", () => {
    const fit = fitTierPoints(tiers)!;
    // 真空绝热板量级：0.004~0.009 W/(m·K)
    expect(fit.lambda).toBeGreaterThan(0.003);
    expect(fit.lambda).toBeLessThan(0.012);
    // 基层 200mm 混凝土 + 内外表面换热阻 ≈ 0.3 上下
    expect(fit.baseResistance).toBeGreaterThan(0.2);
    expect(fit.baseResistance).toBeLessThan(0.5);
    expect(fit.samples).toBe(6);
    expect(fit.maxError).toBeLessThan(0.002);
  });

  it("档位厚度处回算的 K 与图集值一致", () => {
    const fit = fitTierPoints(tiers)!;
    for (const tier of tiers) {
      const k = 1 / (fit.baseResistance + tier.thicknessMm / (fit.lambda * 1000));
      expect(Math.abs(k - tier.kValue)).toBeLessThan(0.003);
    }
  });

  it("差值符合单调递减：厚度越大 K 越小", () => {
    const fit = fitTierPoints(tiers)!;
    const kAt = (mm: number) => 1 / (fit.baseResistance + mm / (fit.lambda * 1000));
    expect(kAt(37)).toBeLessThan(kAt(30));
    expect(kAt(37)).toBeGreaterThan(kAt(45));
  });

  it("档位不足或厚度相同无法拟合时返回 null", () => {
    expect(fitTierPoints([{ thicknessMm: 40, kValue: 0.2 }])).toBeNull();
    expect(fitTierPoints([{ thicknessMm: 40, kValue: 0.2 }, { thicknessMm: 40, kValue: 0.19 }])).toBeNull();
  });
});
