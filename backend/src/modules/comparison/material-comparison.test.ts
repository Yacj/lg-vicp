import { describe, expect, it } from "vitest";
import {
  buildMaterialComparisonRows,
  composeFixedResistance,
  comparisonTargetKs,
  fixedResistanceFromCandidate,
  requiredInsulationThickness
} from "./material-comparison.service.js";

describe("同一目标 K 反算保温层厚度", () => {
  it("EPS（λ=0.039）做到 K=0.30 需要 125mm", () => {
    // R总 = 1/0.30 = 3.3333；固定热阻 0.15 → 需 R=3.1833；δ = 3.1833 × 0.039 = 124.15mm
    expect(requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: 0.039, correctionFactor: 1 }))
      .toEqual({ thicknessMm: 125, reason: "OK" });
  });

  it("修正系数参与换算（α=1.2 时厚度同比增加）", () => {
    const plain = requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: 0.039, correctionFactor: 1 });
    const corrected = requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: 0.039, correctionFactor: 1.2 });
    expect(plain.thicknessMm).toBe(125);
    // 原始 124.15mm × 1.2 = 148.98mm → 向上取整 149
    expect(corrected.thicknessMm).toBe(149);
  });

  it("厚度向上取整，不向下取整（算出来 74.2 不能显示 74）", () => {
    // 1/0.40 − 0.1 = 2.4；2.4 × 0.030 = 0.072 → 72mm（若向下取整会得到 71）
    expect(requiredInsulationThickness({ targetK: 0.40, fixedResistance: 0.1, lambda: 0.030, correctionFactor: 1 }).thicknessMm)
      .toBe(72);
  });

  it("没有导热系数时不编数", () => {
    expect(requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: null, correctionFactor: 1 }))
      .toEqual({ thicknessMm: null, reason: "NO_LAMBDA" });
  });

  it("其他层已把热阻额度用完时，不做负数厚度", () => {
    expect(requiredInsulationThickness({ targetK: 0.30, fixedResistance: 4, lambda: 0.039, correctionFactor: 1 }))
      .toEqual({ thicknessMm: null, reason: "RESISTANCE_NOT_ENOUGH" });
  });

  it("导热系数为 0 或负数视为无效", () => {
    expect(requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: 0, correctionFactor: 1 }).reason).toBe("NO_LAMBDA");
    expect(requiredInsulationThickness({ targetK: 0.30, fixedResistance: 0.15, lambda: -0.039, correctionFactor: 1 }).reason).toBe("NO_LAMBDA");
  });
});

describe("从真实档位取固定热阻", () => {
  it("总热阻减保温层热阻", () => {
    expect(fixedResistanceFromCandidate({ totalResistance: 1.813, productResistance: 1.5 })).toBeCloseTo(0.313, 6);
  });

  it("缺保温层热阻时不假设墙体", () => {
    expect(fixedResistanceFromCandidate({ totalResistance: 1.813, productResistance: null })).toBeNull();
  });

  it("算出来不是正数说明数据有问题，不返回", () => {
    expect(fixedResistanceFromCandidate({ totalResistance: 1.2, productResistance: 1.5 })).toBeNull();
  });
});

describe("对比表组装", () => {
  const materials = [
    { id: "m1", name: "EPS板", level: "033级", thermalConductivity: 0.033, correctionFactor: 1.1, combustionGrade: "B1", thicknessOptionsMm: [20, 30, 50] },
    { id: "m2", name: "岩棉板", level: "150kg/m³", thermalConductivity: 0.040, correctionFactor: 1.2, combustionGrade: "A", thicknessOptionsMm: [] },
    { id: "m3", name: "XPS板", level: null, thermalConductivity: null, correctionFactor: null, combustionGrade: "B2", thicknessOptionsMm: [] }
  ];

  it("每个材料 × 每个目标 K 都出行，目标 K 由严到宽", () => {
    const rows = buildMaterialComparisonRows({ materials, targetKs: [0.20, 0.30, 0.25], fixedResistance: 0.15 });
    expect(rows).toHaveLength(3);
    expect(rows[0]!.thicknessAtTargets.map(item => item.targetK)).toEqual([0.30, 0.25, 0.20]);
  });

  it("同一 K 下岩棉比 EPS 厚（λ 更大）", () => {
    const rows = buildMaterialComparisonRows({ materials, targetKs: [0.30], fixedResistance: 0.15 });
    const eps = rows.find(row => row.materialId === "m1")!.thicknessAtTargets[0]!.thicknessMm!;
    const rockWool = rows.find(row => row.materialId === "m2")!.thicknessAtTargets[0]!.thicknessMm!;
    expect(rockWool).toBeGreaterThan(eps);
  });

  it("带着产品管理里登记的可选厚度，便于和反算厚度对照", () => {
    const rows = buildMaterialComparisonRows({ materials, targetKs: [0.30], fixedResistance: 0.15 });
    expect(rows.find(row => row.materialId === "m1")!.thicknessOptionsMm).toEqual([20, 30, 50]);
    expect(rows.find(row => row.materialId === "m2")!.thicknessOptionsMm).toEqual([]);
  });

  it("缺导热系数的材料标记原因，不给 0", () => {
    const rows = buildMaterialComparisonRows({ materials, targetKs: [0.30], fixedResistance: 0.15 });
    expect(rows.find(row => row.materialId === "m3")!.thicknessAtTargets[0]).toEqual({
      targetK: 0.30,
      thicknessMm: null,
      reason: "NO_LAMBDA"
    });
  });
});

describe("对比用的目标 K 档位", () => {
  it("从客户目标 K 往下取更严格的档（0.30 → 0.30/0.25/0.20/0.15）", () => {
    expect(comparisonTargetKs(0.30)).toEqual([0.30, 0.25, 0.20, 0.15]);
  });

  it("目标 K 很小时只保留该档，不产生 0.03 这种不可能达到的档", () => {
    expect(comparisonTargetKs(0.08)).toEqual([0.08]);
  });

  it("目标 K 很宽松时取最严的几档，最多 4 档", () => {
    expect(comparisonTargetKs(0.55)).toEqual([0.55, 0.45, 0.40, 0.35]);
  });

  it("目标 K 无效时返回空", () => {
    expect(comparisonTargetKs(0)).toEqual([]);
    expect(comparisonTargetKs(Number.NaN)).toEqual([]);
  });
});

describe("固定热阻的来源与口径", () => {
  it("能用档位算出来时，直接用档位", () => {
    const result = composeFixedResistance({ direct: 0.313, surfaceResistance: 0.15, substrateResistance: null });
    expect(result?.value).toBeCloseTo(0.313, 6);
    expect(result?.basis).toBe("FROM_CANDIDATE");
  });

  it("产品层热阻等于总热阻（相减为 0）时，回落到表面换热阻 + 基层墙体", () => {
    // 线上真实情况：2.713 − 2.713 = 0，不能当成"没有其他层"
    const result = composeFixedResistance({ direct: 0, surfaceResistance: 0.15, substrateResistance: 0.1016 });
    expect(result?.value).toBeCloseTo(0.2516, 6);
    expect(result?.basis).toBe("SURFACE_PLUS_SUBSTRATE");
  });

  it("基层墙体也没有时，只计内外表面换热阻并标明", () => {
    const result = composeFixedResistance({ direct: null, surfaceResistance: 0.15, substrateResistance: null });
    expect(result?.value).toBeCloseTo(0.15, 6);
    expect(result?.basis).toBe("SURFACE_ONLY");
  });

  it("算出负的固定热阻说明数据矛盾，不走档位口径", () => {
    const result = composeFixedResistance({ direct: -0.3, surfaceResistance: 0.15, substrateResistance: null });
    expect(result?.basis).toBe("SURFACE_ONLY");
  });

  it("表面换热阻缺省时按 0.15 处理", () => {
    const result = composeFixedResistance({ direct: null, surfaceResistance: 0, substrateResistance: null });
    expect(result?.value).toBeCloseTo(0.15, 6);
  });
});
