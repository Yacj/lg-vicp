import { describe, expect, it } from "vitest";
import {
  FORMULA_VERSION,
  FORMULA_VERSION_V2,
  calculateThermal,
  collectInputErrors,
  type CalcLayer,
  type ResolvedRules
} from "./thermal-calculator.js";

/**
 * VICP-CALC-2 专项：产品内部子层口径。
 *
 * 甲方 Excel 两个示例（`热工计算汇总表` 说明与报告验收基准）：
 *   25mm 整体当量：R=4，R₀≈4.3068，K≈0.2322
 *   35mm 分层：   R=5，R₀≈5.3068，K≈0.1884
 * 两者都有一致的「其余构造层 + 表面换热阻」合计 0.3068，其中表面 0.11 + 0.04。
 */

const baseRules = (formulaVersion: string): ResolvedRules => ({
  ruleId: "rule",
  ruleVersion: 1,
  ruleCode: "TEST-RULE",
  formulaVersion,
  interiorSurfaceResistance: 0.11,
  exteriorSurfaceResistance: 0.04,
  precision: 4,
  roundingMode: "HALF_UP",
  compareField: "K_VALUE",
  compareOperator: "LTE",
  includeNonProductLayers: true,
  includeSurfaceResistances: true
});

/** 其余构造层 fixture：热阻恰为 0.1568（δ=0.1568m，λ=1，a=1），便于对账。 */
const otherLayers: CalcLayer[] = [
  { layerOrder: 1, layerType: "BASE_LAYER", layerName: "基层（fixture）", materialId: null, thicknessM: 0.1568, lambda: 1, correctionFactor: 1 }
];

/** 产品层行：芯材 35mm，热阻 4.8（δ=0.035，λ=0.0072916667 近似）——仅用于构造口径，不是产品参数。 */
const productRow = (resistance: number, layerName = "VICP板（芯材）"): CalcLayer => ({
  layerOrder: 2,
  layerType: "PRODUCT_LAYER",
  layerName,
  materialId: null,
  // 令 δ/(λ×a) = resistance：δ=0.035，λ=0.035/resistance，a=1
  thicknessM: 0.035,
  lambda: 0.035 / resistance,
  correctionFactor: 1
});

describe("VICP-CALC-2 公式版本支持", () => {
  it("v1 规则继续可用（历史结果不变）", () => {
    const outcome = calculateThermal({ mode: "LAYERED", rules: baseRules(FORMULA_VERSION), layers: [...otherLayers, productRow(4.8)] });
    expect(outcome.valid).toBe(true);
    expect(outcome.productResistance).toBeCloseTo(4.8, 6);
  });

  it("v2 规则可被引擎接受，未知版本仍被拒绝", () => {
    const v2 = calculateThermal({ mode: "LAYERED", rules: baseRules(FORMULA_VERSION_V2), layers: [...otherLayers, productRow(4.8)] });
    expect(v2.valid).toBe(true);
    const unknown = collectInputErrors({ mode: "LAYERED", rules: baseRules("VICP-CALC-9"), layers: [productRow(4.8)] });
    expect(unknown.map(error => error.code)).toContain("CALC_FORMULA_UNSUPPORTED");
  });

  it("v1 规则带产品子层时拒绝，避免在同一版本内改变历史口径", () => {
    const errors = collectInputErrors({
      mode: "LAYERED",
      rules: baseRules(FORMULA_VERSION),
      layers: [productRow(4.8)],
      productSubLayers: [{ layerOrder: 1, layerType: "VARIABLE_LAYER", layerName: "包覆层", materialId: null, thicknessM: 0.001, lambda: 0.01, correctionFactor: 1 }]
    });
    expect(errors.map(error => error.code)).toContain("CALC_FORMULA_SUBLAYER_UNSUPPORTED");
  });

  it("产品子层缺 λ 或厚度时报字段级错误，不静默算部分热阻", () => {
    const errors = collectInputErrors({
      mode: "LAYERED",
      rules: baseRules(FORMULA_VERSION_V2),
      layers: [productRow(4.8)],
      productSubLayers: [
        { layerOrder: 1, layerType: "VARIABLE_LAYER", layerName: "包覆层", materialId: null, thicknessM: 0, lambda: 0.01, correctionFactor: 1 },
        { layerOrder: 2, layerType: "VARIABLE_LAYER", layerName: "包覆层2", materialId: null, thicknessM: 0.001, lambda: null, correctionFactor: 1 }
      ]
    });
    expect(errors.map(error => error.field)).toEqual(expect.arrayContaining(["productSubLayers[1].thicknessM", "productSubLayers[2].lambda"]));
  });
});

describe("VICP-CALC-2 还原甲方 35mm 分层示例", () => {
  it("产品整体 R = 芯材 4.8 + 包覆 0.1 + 0.1 = 5.0，R₀≈5.3068，K≈0.1884", () => {
    const outcome = calculateThermal({
      mode: "LAYERED",
      rules: baseRules(FORMULA_VERSION_V2),
      layers: [...otherLayers, productRow(4.8)],
      // 两层包覆各 0.1 m²·K/W：δ=0.001，λ=0.01，a=1
      productSubLayers: [
        { layerOrder: 1, layerType: "VARIABLE_LAYER", layerName: "包覆浆料（内）", materialId: null, thicknessM: 0.001, lambda: 0.01, correctionFactor: 1 },
        { layerOrder: 3, layerType: "VARIABLE_LAYER", layerName: "包覆浆料（外）", materialId: null, thicknessM: 0.001, lambda: 0.01, correctionFactor: 1 }
      ]
    });
    expect(outcome.valid).toBe(true);
    expect(outcome.productResistance).toBeCloseTo(5, 6);
    expect(outcome.totalResistance).toBeCloseTo(5.3068, 6);
    expect(outcome.kValueRounded).toBeCloseTo(0.1884, 4);
  });

  it("未提供子层时 v2 与 v1 结果完全一致，不得假装算进了包覆层", () => {
    const v1 = calculateThermal({ mode: "LAYERED", rules: baseRules(FORMULA_VERSION), layers: [...otherLayers, productRow(4.8)] });
    const v2 = calculateThermal({ mode: "LAYERED", rules: baseRules(FORMULA_VERSION_V2), layers: [...otherLayers, productRow(4.8)] });
    expect(v2.productResistance).toBeCloseTo(v1.productResistance!, 10);
    expect(v2.totalResistance).toBeCloseTo(v1.totalResistance!, 10);
    expect(v2.kValueRounded).toBe(v1.kValueRounded);
    // 未含子层时仍必须能识别出这是「产品层行」口径
    expect(v2.productResistanceScope).toBe("PRODUCT_LAYER_ROWS_ONLY");
  });

  it("VICP-CALC-1 的 25mm 整体当量示例不被本次改动影响", () => {
    const equivalent = calculateThermal({
      mode: "EQUIVALENT",
      rules: baseRules(FORMULA_VERSION),
      layers: [...otherLayers, { layerOrder: 2, layerType: "PRODUCT_LAYER", layerName: "VICP板 25mm", materialId: null, thicknessM: 0.025, lambda: null, correctionFactor: null }],
      // R = 0.025 / (λ_eq × a_eq) = 4 → λ_eq × a_eq = 0.00625
      equivalentParams: { conductivity: 0.005, correctionFactor: 1.25 }
    });
    expect(equivalent.valid).toBe(true);
    expect(equivalent.productResistance).toBeCloseTo(4, 6);
    expect(equivalent.totalResistance).toBeCloseTo(4.3068, 6);
    expect(equivalent.kValueRounded).toBeCloseTo(0.2322, 4);
  });

  it("子层只影响产品热阻，不进非产品层，也不会被重复计入总热阻", () => {
    const withSub = calculateThermal({
      mode: "LAYERED",
      rules: baseRules(FORMULA_VERSION_V2),
      layers: [...otherLayers, productRow(4.8)],
      productSubLayers: [{ layerOrder: 1, layerType: "VARIABLE_LAYER", layerName: "包覆", materialId: null, thicknessM: 0.001, lambda: 0.01, correctionFactor: 1 }]
    });
    expect(withSub.productResistance).toBeCloseTo(4.9, 6);
    // 总热阻 = 4.9 + 0.1568 + 0.15
    expect(withSub.totalResistance).toBeCloseTo(5.2068, 6);
  });
});
