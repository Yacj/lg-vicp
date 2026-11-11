import { describe, expect, it } from "vitest";
import { computeLayers } from "./client-thermal-compute.service.js";

/**
 * 对拍客户给的《VICP热工计算表格公式.xls》：
 * 这张表有两张并排的表，算法不同，必须都算得出来。
 * 用 Excel 里的原始数值锁死，避免以后有人把 α 修正漏掉或把厚度单位弄错（mm 当 m）。
 */
const BASE_LAYERS = [
  { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, alpha: 1 },
  { name: "钢筋混凝土", thicknessMm: 200, lambda: 1.87, alpha: 1 },
  { name: "找平层", thicknessMm: 15, lambda: 0.93, alpha: 1 },
  { name: "粘结砂浆", thicknessMm: 5, lambda: 0.93, alpha: 1 }
];
const FINISH_LAYER = { name: "抹面胶浆", thicknessMm: 5, lambda: 0.93, alpha: 1 };

describe("逐层热工计算（对拍客户 Excel）", () => {
  it("表一 整体计算：25mm 复合保温板 → ΣR=4.157、R₀=4.307、K=0.232", () => {
    const layers = [...BASE_LAYERS, { name: "VICP复合保温板", thicknessMm: null, lambda: 0.005, alpha: 1.25 }, FINISH_LAYER];
    const result = computeLayers(layers, [25]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sumR).toBeCloseTo(4.1568, 3);
    expect(result.r0).toBeCloseTo(4.3068, 3);
    expect(result.kValue).toBeCloseTo(0.2322, 3);
  });

  it("表二 分层计算：浆料10+真空板15+浆料10 → ΣR=5.157、R₀=5.307、K=0.188", () => {
    const layers = [
      ...BASE_LAYERS,
      { name: "包覆浆料", thicknessMm: 10, lambda: 0.08, alpha: 1.25 },
      { name: "真空绝热板", thicknessMm: null, lambda: 0.0025, alpha: 1.25 },
      { name: "包覆浆料", thicknessMm: 10, lambda: 0.08, alpha: 1.25 },
      FINISH_LAYER
    ];
    const result = computeLayers(layers, [15]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sumR).toBeCloseTo(5.1568, 3);
    expect(result.r0).toBeCloseTo(5.3068, 3);
    expect(result.kValue).toBeCloseTo(0.1884, 3);
    expect(result.variableIndexes).toEqual([5]);
  });

  it("修正系数 α 真的参与计算：漏掉 α 会把 K 算小", () => {
    const withAlpha = computeLayers([{ name: "板", thicknessMm: null, lambda: 0.005, alpha: 1.25 }], [25]);
    const withoutAlpha = computeLayers([{ name: "板", thicknessMm: null, lambda: 0.005, alpha: 1 }], [25]);
    expect(withAlpha.ok && withoutAlpha.ok).toBe(true);
    if (!withAlpha.ok || !withoutAlpha.ok) return;
    // 25mm/0.005/1.25 = 4.000；25mm/0.005/1 = 5.000
    expect(withAlpha.layers[0]!.resistance).toBeCloseTo(4, 6);
    expect(withoutAlpha.layers[0]!.resistance).toBeCloseTo(5, 6);
    expect(withAlpha.kValue).toBeGreaterThan(withoutAlpha.kValue);
  });

  it("多子层构造要逐层填厚度，缺一层就报错而不是瞎算", () => {
    const layers = [
      { name: "包覆浆料", thicknessMm: null, lambda: 0.08, alpha: 1.25 },
      { name: "真空绝热板", thicknessMm: null, lambda: 0.0025, alpha: 1.25 }
    ];
    const missing = computeLayers(layers, [10]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe("THICKNESS_COUNT_MISMATCH");
    const full = computeLayers(layers, [10, 15]);
    expect(full.ok).toBe(true);
  });

  it("缺导热系数或厚度非法时拒绝计算，不给假数值", () => {
    expect(computeLayers([{ name: "板", thicknessMm: null, lambda: null, alpha: 1 }], [25]).ok).toBe(false);
    expect(computeLayers([{ name: "板", thicknessMm: null, lambda: 0.005, alpha: 1 }], [0]).ok).toBe(false);
  });
});
