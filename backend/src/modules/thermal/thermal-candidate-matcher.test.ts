import { describe, expect, it } from "vitest";
import {
  type CandidateRow,
  evaluateConditions,
  isMetricCondition,
  matchThermalCandidates
} from "./thermal-candidate-matcher.js";

/** fixture：钢筋混凝土基层 200mm 方案（system S1）+ I/II 型规格 + 已发布厚度档 */
function makeRow(overrides: Partial<CandidateRow>): CandidateRow {
  return {
    rowId: "row-1",
    setId: "set-1",
    setCode: "ATLAS-2024",
    setVersion: 2,
    setPriority: 0,
    setBuildingTypes: ["住宅", "公共建筑"],
    schemeId: "scheme-a",
    schemeCode: "A1-1",
    schemeVersion: 1,
    systemId: "system-s1",
    systemCode: "EW-EXT",
    systemName: "外墙外保温系统",
    substrateMaterial: "钢筋混凝土",
    substrateThickness: 200,
    atlasPage: "P12",
    productSpecId: "spec-i",
    specCode: "VICP-I-20",
    specVersion: 1,
    specClass: "I",
    thicknessMm: 20,
    productThermalResistance: 1.2,
    totalThermalResistance: 3.8,
    kValue: 0.32,
    evidenceSource: "《VICP外墙保温系统建筑构造图集》",
    evidenceRef: "P12 表3",
    ...overrides
  };
}

/** scheme A + I 型规格的厚度档序列：20/25/30/35mm */
const baseRows: CandidateRow[] = [
  makeRow({ rowId: "row-20", thicknessMm: 20, totalThermalResistance: 3.8, kValue: 0.32 }),
  makeRow({ rowId: "row-25", thicknessMm: 25, totalThermalResistance: 4.2, kValue: 0.25 }),
  makeRow({ rowId: "row-30", thicknessMm: 30, totalThermalResistance: 4.6, kValue: 0.22 }),
  makeRow({ rowId: "row-35", thicknessMm: 35, totalThermalResistance: 5.0, kValue: 0.19 })
];

describe("候选条件三态判定 evaluateConditions", () => {
  it("基层文本双向包含匹配（容忍 200mm钢筋混凝土 写法）", () => {
    const row = baseRows[0]!;
    const state = evaluateConditions(row, { substrateMaterial: "200mm钢筋混凝土" });
    expect(state.matched).toContain("substrateMaterial");
    expect(state.unmatched).toHaveLength(0);
  });

  it("基层厚度 ±0.5mm 命中，不符则未命中", () => {
    expect(evaluateConditions(baseRows[0]!, { substrateThickness: 200.4 }).matched).toContain("substrateThickness");
    expect(evaluateConditions(baseRows[0]!, { substrateThickness: 250 }).unmatched).toContain("substrateThickness");
  });

  it("基层厚度缺失（方案未填）标注 missing 而不排除", () => {
    const state = evaluateConditions({ ...baseRows[0]!, substrateThickness: null }, { substrateThickness: 200 });
    expect(state.missing).toContain("substrateThickness");
    expect(state.unmatched).toHaveLength(0);
  });

  it("buildingType 未配置（集数组为空）标注 missing", () => {
    const state = evaluateConditions({ ...baseRows[0]!, setBuildingTypes: [] }, { buildingType: "住宅" });
    expect(state.missing).toContain("buildingType");
  });

  it("居住和公共的枚举能对上选用表里的中文建筑类型", () => {
    expect(evaluateConditions({ ...baseRows[0]!, setBuildingTypes: ["住宅"] }, { buildingType: "RESIDENTIAL" }).matched).toContain("buildingType");
    expect(evaluateConditions({ ...baseRows[0]!, setBuildingTypes: ["公共建筑"] }, { buildingType: "PUBLIC" }).matched).toContain("buildingType");
    expect(evaluateConditions({ ...baseRows[0]!, setBuildingTypes: ["住宅"] }, { buildingType: "PUBLIC" }).unmatched).toContain("buildingType");
  });

  it("K 值条件：kValue <= targetK 命中", () => {
    expect(evaluateConditions(baseRows[0]!, { targetK: 0.32 }).matched).toContain("targetK");
    expect(evaluateConditions(baseRows[0]!, { targetK: 0.25 }).unmatched).toContain("targetK");
  });

  it("specClass 为 null 的计算样例不得被 I/II/III 查询命中", () => {
    const state = evaluateConditions({ ...baseRows[0]!, specClass: null }, { specClass: "I" });
    expect(state.unmatched).toContain("specClass");
    expect(state.matched).not.toContain("specClass");
    const outcome = matchThermalCandidates(
      [{ ...baseRows[0]!, rowId: "xls-calc", specClass: null, thicknessMm: 25, kValue: 0.23 }],
      { specClass: "I", targetK: 0.3 }
    );
    expect(outcome.candidates).toHaveLength(0);
  });

  it("热阻条件：totalThermalResistance >= target 命中", () => {
    expect(evaluateConditions(baseRows[1]!, { targetResistance: 4.2 }).matched).toContain("targetResistance");
    expect(evaluateConditions(baseRows[1]!, { targetResistance: 4.3 }).unmatched).toContain("targetResistance");
  });
});

describe("验收 1：200mm 钢筋混凝土、Ⅰ型 VICP、K≤0.25 返回 25mm 及以上匹配行", () => {
  it("精确返回 25/30/35 三档，20mm 不满足 K 被排除", () => {
    const outcome = matchThermalCandidates(baseRows, {
      substrateMaterial: "200mm钢筋混凝土",
      substrateThickness: 200,
      specClass: "I",
      targetK: 0.25
    });
    expect(outcome.candidates.map((c) => c.result.thicknessMm)).toEqual([25, 30, 35]);
    expect(outcome.candidates.every((c) => c.matchType === "EXACT")).toBe(true);
    expect(outcome.candidates[0]!.matchedConditions).toEqual(
      expect.arrayContaining(["substrateMaterial", "substrateThickness", "specClass", "targetK"])
    );
  });

  it("候选携带方案/系统/规格/集/证据完整来源信息", () => {
    const outcome = matchThermalCandidates(baseRows, { specClass: "I", targetK: 0.25 });
    const c = outcome.candidates[0]!;
    expect(c.scheme).toMatchObject({ code: "A1-1", substrateMaterial: "钢筋混凝土", atlasPage: "P12" });
    expect(c.system).toMatchObject({ code: "EW-EXT" });
    expect(c.productSpec).toMatchObject({ specCode: "VICP-I-20", specClass: "I" });
    expect(c.set).toMatchObject({ code: "ATLAS-2024", version: 2 });
    expect(c.evidence).toMatchObject({ ref: "P12 表3" });
  });
});

describe("验收 2：条件不完整时返回宽泛候选与缺失标注，不伪造精确结论", () => {
  it("仅给基层材料：返回全部 4 档宽泛候选", () => {
    const outcome = matchThermalCandidates(baseRows, { substrateMaterial: "钢筋混凝土" });
    expect(outcome.candidates).toHaveLength(4);
    expect(outcome.candidates.every((c) => c.unmatchedConditions.length === 0)).toBe(true);
  });

  it("全部行基层厚度缺失时 globalMissingConditions 标注 substrateThickness", () => {
    const rows = baseRows.map((r) => ({ ...r, substrateThickness: null }));
    const outcome = matchThermalCandidates(rows, { substrateThickness: 200 });
    expect(outcome.globalMissingConditions).toContain("substrateThickness");
    expect(outcome.candidates.length).toBeGreaterThan(0);
  });

  it("全部集未配置建筑类型时 globalMissingConditions 标注 buildingType", () => {
    const rows = baseRows.map((r) => ({ ...r, setBuildingTypes: [] }));
    const outcome = matchThermalCandidates(rows, { buildingType: "住宅" });
    expect(outcome.globalMissingConditions).toContain("buildingType");
    expect(outcome.candidates).toHaveLength(4);
  });

  it("无任何条件：返回全部行（宽泛）", () => {
    const outcome = matchThermalCandidates(baseRows, {});
    expect(outcome.candidates).toHaveLength(4);
  });
});

describe("验收 3：无 22mm 标准档时返回相邻已发布规格或无结果", () => {
  it("neighborTolerance=1：返回 20/25mm 相邻档（gap=1），30mm 超出容差", () => {
    const outcome = matchThermalCandidates(baseRows, { thicknessMm: 22 });
    expect(outcome.candidates.map((c) => [c.result.thicknessMm, c.matchType, c.neighborGap])).toEqual([
      [20, "NEIGHBOR", 1],
      [25, "NEIGHBOR", 1]
    ]);
    expect(outcome.candidates[0]!.unmatchedConditions).toContain("thickness");
  });

  it("neighborTolerance=0：禁止相邻匹配，返回空候选", () => {
    const outcome = matchThermalCandidates(baseRows, { thicknessMm: 22 }, { neighborTolerance: 0 });
    expect(outcome.candidates).toHaveLength(0);
  });

  it("相邻档同样受其他条件约束（K 不满足的相邻档不返回）", () => {
    const outcome = matchThermalCandidates(baseRows, { thicknessMm: 22, targetK: 0.25 });
    expect(outcome.candidates.map((c) => c.result.thicknessMm)).toEqual([25]);
  });

  it("精确厚度有命中档时不产生相邻规格", () => {
    const outcome = matchThermalCandidates(baseRows, { thicknessMm: 25 });
    expect(outcome.candidates).toHaveLength(1);
    expect(outcome.candidates[0]).toMatchObject({ matchType: "EXACT", neighborGap: null });
  });

  it("区间查询不产生相邻规格，仅区间内行", () => {
    const outcome = matchThermalCandidates(baseRows, { thicknessMin: 25, thicknessMax: 30 });
    expect(outcome.candidates.map((c) => c.result.thicknessMm)).toEqual([25, 30]);
    expect(outcome.candidates.every((c) => c.matchType === "EXACT")).toBe(true);
  });
});

describe("排序规则（只按后台规则，不宣称最优）", () => {
  it("命中条件数降序：数据齐全的行排在数据缺失行之前", () => {
    const rows = [
      baseRows[1]!,
      { ...baseRows[1]!, rowId: "row-25-no-thickness", substrateThickness: null }
    ];
    const outcome = matchThermalCandidates(rows, { substrateThickness: 200, specClass: "I", targetK: 0.25 });
    expect(outcome.candidates).toHaveLength(2);
    expect(outcome.candidates[0]!.matchedConditions.length).toBeGreaterThan(outcome.candidates[1]!.matchedConditions.length);
    expect(outcome.candidates[0]!.candidateId).toBe("row-25");
    expect(outcome.candidates[1]!.missingConditions).toContain("substrateThickness");
  });

  it("同条件厚度升序 → 集 priority 升序 → 集版本降序", () => {
    const rows = [
      // 同厚度 25mm：priority 0 的两行按版本降序（row-25c v3 先于 row-25 v2），priority 1 排后
      baseRows[1]!,
      { ...baseRows[1]!, rowId: "row-25b", setId: "set-2", setCode: "ATLAS-2023", setVersion: 9, setPriority: 1 },
      { ...baseRows[1]!, rowId: "row-25c", setId: "set-3", setCode: "ATLAS-2025", setVersion: 3, setPriority: 0 },
      // 厚度 30mm 同 priority/version：排在 25mm 之后
      baseRows[2]!
    ];
    const outcome = matchThermalCandidates(rows, {});
    expect(outcome.candidates.map((c) => c.candidateId)).toEqual(["row-25c", "row-25", "row-25b", "row-30"]);
  });

  it("EXACT 候选排在 NEIGHBOR 之前（混合场景）", () => {
    const rows = [
      ...baseRows,
      // scheme B 组：含 22mm 精确档
      { ...baseRows[1]!, rowId: "row-b-22", schemeId: "scheme-b", schemeCode: "B1-1", thicknessMm: 22, kValue: 0.26 },
      { ...baseRows[1]!, rowId: "row-b-26", schemeId: "scheme-b", schemeCode: "B1-1", thicknessMm: 26, kValue: 0.24 }
    ];
    const outcome = matchThermalCandidates(rows, { thicknessMm: 22 });
    expect(outcome.candidates[0]).toMatchObject({ candidateId: "row-b-22", matchType: "EXACT" });
    expect(outcome.candidates.slice(1).every((c) => c.matchType === "NEIGHBOR")).toBe(true);
  });
});
describe("目标 K 值最接近优先排序（甲方规则：K≤目标且最接近 targetK 优先）", () => {
  // thicknessMm 与 kValue 反向（厚度越厚 K 越小）：旧排序按厚度升序，
  // 新排序在提供 targetK 时按 targetK - kValue 升序（最接近目标优先）。
  const gapRows = [
    makeRow({ rowId: "row-near", thicknessMm: 30, totalThermalResistance: 4.35, kValue: 0.232 }),
    makeRow({ rowId: "row-mid", thicknessMm: 40, totalThermalResistance: 5.1, kValue: 0.196 }),
    makeRow({ rowId: "row-far", thicknessMm: 50, totalThermalResistance: 5.9, kValue: 0.169 }),
    // K > targetK 的行不进入合格候选
    makeRow({ rowId: "row-over", thicknessMm: 20, totalThermalResistance: 3.8, kValue: 0.32 })
  ];

  it("targetK=0.25：K=0.232 排在 0.196、0.169 之前（kGap 升序）", () => {
    const outcome = matchThermalCandidates(gapRows, { specClass: "I", targetK: 0.25 });
    expect(outcome.candidates.map((c) => c.result.kValue)).toEqual([0.232, 0.196, 0.169]);
  });

  it("K > targetK 的候选被排除，其余全部返回（不只返回第一条）", () => {
    const outcome = matchThermalCandidates(gapRows, { specClass: "I", targetK: 0.25 });
    expect(outcome.candidates).toHaveLength(3);
    expect(outcome.candidates.some((c) => c.candidateId === "row-over")).toBe(false);
  });

  it("候选携带 ranking：kGap = targetK - kValue，首条标记 isClosestToTarget", () => {
    const outcome = matchThermalCandidates(gapRows, { specClass: "I", targetK: 0.25 });
    const [first, second] = outcome.candidates;
    expect(first!.ranking).toEqual({ kGap: 0.018, isClosestToTarget: true });
    expect(second!.ranking).toEqual({ kGap: 0.054, isClosestToTarget: false });
    expect(outcome.candidates.filter((c) => c.ranking?.isClosestToTarget)).toHaveLength(1);
  });

  it("targetK 缺省由限值填充时同样生效（服务层语义一致）", () => {
    const outcome = matchThermalCandidates(gapRows, { specClass: "I", targetK: 0.2 });
    // targetK=0.2：仅 K ≤ 0.2 的 0.196/0.169 合格，0.196 更接近
    expect(outcome.candidates.map((c) => c.result.kValue)).toEqual([0.196, 0.169]);
    expect(outcome.candidates[0]!.ranking).toEqual({ kGap: 0.004, isClosestToTarget: true });
  });

  it("无 targetK 时维持原有厚度升序排序，且不产生 ranking", () => {
    const outcome = matchThermalCandidates(gapRows, { specClass: "I" });
    expect(outcome.candidates.map((c) => c.result.thicknessMm)).toEqual([20, 30, 40, 50]);
    expect(outcome.candidates.every((c) => c.ranking === undefined)).toBe(true);
  });
});

/**
 * 阶段2 B1：「数据缺列」与「有值但不达标」是两种不同故障。
 * 把缺列说成「没有满足条件的方案」会让用户以为资料里存在别的方案，
 * 因此三态里 missing 必须与 unmatched 分开，且缺指标的行不得进入候选。
 */
describe("指标列缺失 vs 指标不满足（诊断必须分开）", () => {
  const rowsWithProductR = [
    makeRow({ rowId: "row-pr-1", thicknessMm: 20, productThermalResistance: 4.0, totalThermalResistance: 4.3 }),
    makeRow({ rowId: "row-pr-2", thicknessMm: 25, productThermalResistance: 5.0, totalThermalResistance: 5.3 })
  ];

  it("行缺该指标值 → 归入 missing，不得归入 unmatched", () => {
    const rowWithoutProductR = { ...rowsWithProductR[0]!, productThermalResistance: undefined } as unknown as CandidateRow;
    const state = evaluateConditions(rowWithoutProductR, { metric: "PRODUCT_R", targetValue: 4, filters: [{ metric: "PRODUCT_R", targetValue: 4, mode: "APPROX" }] });
    expect(state.missing).toContain("PRODUCT_R");
    expect(state.unmatched).not.toContain("PRODUCT_R");
  });

  it("行有该指标但不达标 → 归入 unmatched，不得归入 missing", () => {
    const state = evaluateConditions(rowsWithProductR[0]!, { metric: "PRODUCT_R", targetValue: 5, filters: [{ metric: "PRODUCT_R", targetValue: 5, mode: "APPROX" }] });
    expect(state.unmatched).toContain("PRODUCT_R");
    expect(state.missing).not.toContain("PRODUCT_R");
  });

  it("缺指标的行不进入候选（不得返回一条没有该指标的记录）", () => {
    const rows = [
      { ...rowsWithProductR[0]!, productThermalResistance: undefined } as unknown as CandidateRow,
      rowsWithProductR[1]!
    ];
    const outcome = matchThermalCandidates(rows, { metric: "PRODUCT_R", targetValue: 5, filters: [{ metric: "PRODUCT_R", targetValue: 5, mode: "APPROX" }] });
    expect(outcome.candidates.map((c) => c.candidateId)).toEqual(["row-pr-2"]);
  });

  it("整表都缺该指标 → globalMissingConditions 记录该指标（无字段）", () => {
    const rows = rowsWithProductR.map((row) => ({ ...row, productThermalResistance: undefined } as unknown as CandidateRow));
    const outcome = matchThermalCandidates(rows, { metric: "PRODUCT_R", targetValue: 5, filters: [{ metric: "PRODUCT_R", targetValue: 5, mode: "APPROX" }] });
    expect(outcome.candidates).toHaveLength(0);
    expect(outcome.globalMissingConditions).toContain("PRODUCT_R");
  });

  it("只有部分行缺该指标 → 不报「无字段」，仍按有值的行正常匹配", () => {
    const rows = [
      { ...rowsWithProductR[0]!, productThermalResistance: undefined } as unknown as CandidateRow,
      rowsWithProductR[1]!
    ];
    const outcome = matchThermalCandidates(rows, { metric: "PRODUCT_R", targetValue: 5, filters: [{ metric: "PRODUCT_R", targetValue: 5, mode: "APPROX" }] });
    expect(outcome.globalMissingConditions).not.toContain("PRODUCT_R");
    expect(outcome.candidates).toHaveLength(1);
  });

  it("PRODUCT_R 只读产品层热阻字段，不拿总热阻顶上（4.0 vs R₀=4.3 不得互认）", () => {
    // 查询产品层 R≈4.3：该行产品层 R 是 4.0、总热阻才是 4.3，不得命中。
    const outcome = matchThermalCandidates(rowsWithProductR, { metric: "PRODUCT_R", targetValue: 4.3, filters: [{ metric: "PRODUCT_R", targetValue: 4.3, mode: "APPROX" }] });
    expect(outcome.candidates).toHaveLength(0);
    // 反向：查询总热阻 R₀≈4.0 时也不得命中该行（产品层 R=4.0 不能冒充总热阻）。
    const totalOutcome = matchThermalCandidates(rowsWithProductR, { metric: "TOTAL_R", targetValue: 4.0, filters: [{ metric: "TOTAL_R", targetValue: 4.0, mode: "APPROX" }] });
    expect(totalOutcome.candidates).toHaveLength(0);
  });

  it("isMetricCondition 只把热工指标类条件算作指标（体系/型号/厚度不算）", () => {
    expect(isMetricCondition("PRODUCT_R")).toBe(true);
    expect(isMetricCondition("TOTAL_R")).toBe(true);
    expect(isMetricCondition("K")).toBe(true);
    expect(isMetricCondition("thickness")).toBe(false);
    expect(isMetricCondition("specClass")).toBe(false);
    expect(isMetricCondition("substrateThickness")).toBe(false);
  });
});

describe("推荐优先级参与候选排序（T09 / T10）", () => {
  /** 受控 fixture：X 优先级最高但 K 超限；Y/Z 同优先级、厚度不同 */
  const priorityRows: CandidateRow[] = [
    makeRow({ rowId: "X", thicknessMm: 20, totalThermalResistance: 3.2, kValue: 0.31, recommendPriority: 4 }),
    makeRow({ rowId: "Y", thicknessMm: 25, totalThermalResistance: 3.6, kValue: 0.28, recommendPriority: 3 }),
    makeRow({ rowId: "Z", thicknessMm: 18, totalThermalResistance: 3.7, kValue: 0.27, recommendPriority: 3 })
  ];

  it("T09：先按硬约束排除超目标 K 的高优先级候选，再按优先级降序、同级厚度升序", () => {
    const outcome = matchThermalCandidates(priorityRows, { targetK: 0.3, kMode: "MAX_LIMIT" });
    expect(outcome.candidates.map(candidate => candidate.candidateId)).toEqual(["Z", "Y"]);
    // X 被排除的原因必须是 K 条件未命中，而不是优先级不足
    expect(outcome.candidates.some(candidate => candidate.candidateId === "X")).toBe(false);
  });

  it("T10：优先级高的排在更薄的前面，但厚度信息不被篡改", () => {
    const rows: CandidateRow[] = [
      makeRow({ rowId: "A", thicknessMm: 25, totalThermalResistance: 3.8, kValue: 0.26, recommendPriority: 4 }),
      makeRow({ rowId: "B", thicknessMm: 15, totalThermalResistance: 3.4, kValue: 0.29, recommendPriority: 3 })
    ];
    const outcome = matchThermalCandidates(rows, { targetK: 0.3, kMode: "MAX_LIMIT" });
    expect(outcome.candidates.map(candidate => candidate.candidateId)).toEqual(["A", "B"]);
    expect(outcome.candidates.map(candidate => candidate.result.thicknessMm)).toEqual([25, 15]);
    expect(outcome.candidates[0]!.recommendPriority).toBe(4);
  });

  it("未配置优先级时保持既有顺序（旧行为不被新排序层改变）", () => {
    const rows: CandidateRow[] = [
      makeRow({ rowId: "thick-30", thicknessMm: 30, totalThermalResistance: 4.6, kValue: 0.22 }),
      makeRow({ rowId: "thick-25", thicknessMm: 25, totalThermalResistance: 4.2, kValue: 0.25 }),
      makeRow({ rowId: "thick-35", thicknessMm: 35, totalThermalResistance: 5.0, kValue: 0.19 })
    ];
    const outcome = matchThermalCandidates(rows, { targetK: 0.3, kMode: "MAX_LIMIT" });
    // MAX_LIMIT 下旧逻辑按 targetK - K 升序：最接近上限（0.25）者优先
    expect(outcome.candidates.map(candidate => candidate.candidateId)).toEqual(["thick-25", "thick-30", "thick-35"]);
  });

  it("指定分层时不返回当量记录，未标注算法的记录也不凑数", () => {
    const rows: CandidateRow[] = [
      makeRow({ rowId: "layered", calculationMode: "LAYERED", kValue: 0.28 }),
      makeRow({ rowId: "equivalent", calculationMode: "EQUIVALENT", kValue: 0.27 }),
      makeRow({ rowId: "unset", calculationMode: null, kValue: 0.26 })
    ];
    const outcome = matchThermalCandidates(rows, { targetK: 0.3, kMode: "MAX_LIMIT", calculationMode: "LAYERED" });
    expect(outcome.candidates.map(candidate => candidate.candidateId)).toEqual(["layered"]);
  });
});
