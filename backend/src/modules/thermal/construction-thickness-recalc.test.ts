import { describe, expect, it } from "vitest";
import { recalcFromLayers, type ThicknessRecalcLayer } from "./construction-thickness-recalc.service.js";

/** Y 型 D4-1 图集分层页的真实层数据（p28） */
const D4_1_LAYERS: ThicknessRecalcLayer[] = [
  { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, correction: 1, resistance: 0.023, isCore: false },
  { name: "钢筋混凝土", thicknessMm: 180, lambda: 1.74, correction: 1, resistance: 0.103, isCore: false },
  { name: "VIPC复合外模板", thicknessMm: 15, lambda: 0.005, correction: 1.3, resistance: 2.308, isCore: false },
  { name: "粘结砂浆", thicknessMm: 3, lambda: 0.93, correction: 1, resistance: 0.003, isCore: false },
  { name: "岩棉条", thicknessMm: 30, lambda: 0.046, correction: 1.15, resistance: 0.567, isCore: true },
  { name: "抗裂砂浆", thicknessMm: 10, lambda: 0.93, correction: 1, resistance: 0.01, isCore: false },
  { name: "抹面胶浆", thicknessMm: 5, lambda: 0.93, correction: 1, resistance: 0.005, isCore: false }
];

const SYSTEM = "Y型VICP复合外模板保温系统";

describe("按指定厚度重算构造", () => {
  /** 图集原厚度 30mm 算出来要能对上图集标注的 K（约 0.316），否则公式用错了 */
  it("原始厚度算出的 K 与图集一致", () => {
    const r = recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 30 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kValue).toBeCloseTo(0.316, 2);
    expect(r.totalResistance).toBeCloseTo(3.169, 2);
  });

  /** 客户说「岩棉 50mm」→ 芯材 50，板厚 = 50 + 固定层 28 = 78 */
  it("说芯材 50mm：板厚 78mm，K 按 50mm 岩棉算", () => {
    const r = recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 50 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.coreThicknessMm).toBe(50);
    expect(r.fixedLayerMm).toBe(28);
    expect(r.plateThicknessMm).toBe(78);
    // ΣR = 0.023+0.103+2.308+0.003+0.945+0.0108+0.0054 ≈ 3.398，R0 ≈ 3.548，K ≈ 0.282
    expect(r.kValue).toBeCloseTo(0.282, 2);
  });

  /** 客户说「保温层 78mm」（板厚）→ 芯材只剩 50，结果应与上面一致 */
  it("说板厚 78mm：和说芯材 50mm 得到同一个 K", () => {
    const byCore = recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 50 });
    const byPlate = recalcFromLayers(D4_1_LAYERS, SYSTEM, {
      code: "外墙D4-1", newThicknessMm: 78, asPlateTotal: true
    });
    expect(byCore.ok && byPlate.ok).toBe(true);
    if (!byCore.ok || !byPlate.ok) return;
    expect(byPlate.coreThicknessMm).toBe(50);
    expect(byPlate.kValue).toBeCloseTo(byCore.kValue, 4);
  });

  /**
   * 板厚小于固定层时芯材会变成负数。
   * Y 型固定层 28mm，客户说「保温层 20mm」是不成立的，必须报错而不是给个负厚度算出的 K。
   */
  it("板厚小于固定层时明确报错", () => {
    const r = recalcFromLayers(D4_1_LAYERS, SYSTEM, {
      code: "外墙D4-1", newThicknessMm: 20, asPlateTotal: true
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("INVALID_THICKNESS");
    expect(r.message).toContain("28");
  });

  /** 加厚以后 K 必须变小，方向反了说明公式取倒数取错 */
  it("厚度越大 K 越小", () => {
    const thin = recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 40 });
    const thick = recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 80 });
    expect(thin.ok && thick.ok).toBe(true);
    if (!thin.ok || !thick.ok) return;
    expect(thick.kValue).toBeLessThan(thin.kValue);
  });

  it("不合理厚度直接拒绝", () => {
    expect(recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 0 }).ok).toBe(false);
    expect(recalcFromLayers(D4_1_LAYERS, SYSTEM, { code: "外墙D4-1", newThicknessMm: 2000 }).ok).toBe(false);
  });
});
