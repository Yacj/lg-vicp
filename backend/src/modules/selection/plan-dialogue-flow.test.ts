import { describe, expect, it } from "vitest";
import { resolveBuildingType } from "../../shared/building-type.js";
import { confirmsHeatTransferCoefficient, resistanceDialogueTurn } from "../ai/domain-clarification.js";
import { matchPublishedSystems } from "./selection-system-match.js";
import { groundComparator } from "./selection-delta.js";
import { computeTaskProgress, selectionNextAsk, type SelectionPartProgressInput } from "./selection-task-progress.js";
import { keepThinnestCompliant, layeredFallbackNote } from "./selection-recommendation.js";
import type { CandidateResult } from "../thermal/thermal-candidate-matcher.js";

/**
 * 按 plan/11_对话流程.md 走几轮纯逻辑对话。
 * 不调用模型，不写数据库。用来核对五步门禁和推荐收口是否还能串起来。
 */

function part(overrides: Partial<SelectionPartProgressInput> = {}): SelectionPartProgressInput {
  return {
    partId: "wall",
    applicationPart: "EXTERNAL_WALL",
    systemScope: ["sys-1"],
    targetK: 0.3,
    targetKSource: "USER_INPUT",
    calculationMode: "EQUIVALENT",
    readiness: "READY",
    modeCandidates: ["EQUIVALENT"],
    ...overrides
  };
}

function row(partial: { id: string; thicknessMm: number; kValue: number; priority?: number | null; product?: string }): CandidateResult {
  return {
    candidateId: partial.id,
    recommendPriority: partial.priority,
    calculationMode: "EQUIVALENT",
    matchType: "EXACT",
    neighborGap: null,
    matchedConditions: [],
    unmatchedConditions: [],
    missingConditions: [],
    scheme: { id: "scheme", code: "A", version: 1, substrateMaterial: "混凝土", substrateThickness: 200, atlasPage: null },
    system: { id: "system", code: null, name: "薄抹灰" },
    productSpec: { id: partial.product ?? "spec", specCode: "S", specVersion: 1, specClass: "I" },
    set: { id: "set", code: "SET", version: 1, priority: 0, buildingTypes: [] },
    result: { thicknessMm: partial.thicknessMm, kValue: partial.kValue, productThermalResistance: 1, totalThermalResistance: 2 },
    evidence: { source: "知识库", ref: "页" },
    catalogProductId: partial.product ?? null
  };
}

describe("对话流程能否走通", () => {
  it("一句什么都没说时，先问城市和民用还是公共建筑，不能推荐", () => {
    const progress = computeTaskProgress({ regionResolution: null, buildingType: null, parts: [], confirmed: false, comparisonDecided: false });
    expect(progress.currentStep).toBe(1);
    expect(progress.canEnterStep4).toBe(false);
    // 追问后面还跟了一段「也可以一次说完…」的示例，这里只断言主干，避免文案微调就红灯
    expect(progress.nextAsk).toMatchObject({ kind: "cityType", choice: false });
    expect(String(progress.nextAsk?.text)).toContain("麻烦说明项目在哪个城市、是居住（民用住宅）还是公共建筑");
  });

  it("杭州已经确定后，只补建筑类型；办公楼记为公共建筑", () => {
    const progress = computeTaskProgress({ regionResolution: "RESOLVED", buildingType: null, parts: [], confirmed: false });
    expect(String(progress.nextAsk?.text)).toContain("这个项目是居住（民用住宅），还是公共建筑？");
    expect(resolveBuildingType("办公楼")).toMatchObject({ status: "RESOLVED", value: "PUBLIC" });
    expect(resolveBuildingType("民用建筑")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "PARENT_CATEGORY" });
  });

  it("外墙没有传热系数时，整单不能进入推荐；屋面已有的 K 仍留着", () => {
    const progress = computeTaskProgress({
      regionResolution: "RESOLVED",
      buildingType: "PUBLIC",
      confirmed: false,
      parts: [
        part({ partId: "wall", targetK: null, targetKSource: null, readiness: "INCOMPLETE" }),
        part({ partId: "roof", applicationPart: "ROOF", targetK: 0.25, readiness: "INCOMPLETE" })
      ]
    });
    expect(progress.canEnterStep4).toBe(false);
    expect(progress.nextAsk).toMatchObject({ kind: "targetK", partId: "wall" });
    expect(progress.nextMissingFields.some(item => item.partId === "roof")).toBe(false);
  });

  it("低于是严格小于，不超过才是小于等于；两种说法同时出现就不收", () => {
    expect(groundComparator("外墙 K<0.30", "LTE")).toBe("LT");
    expect(groundComparator("外墙 K≤0.30", "LT")).toBe("LTE");
    expect(groundComparator("低于且不超过 0.30", "LTE")).toBeNull();
  });

  it("体系简称能对上全名，确认传热系数时接受口语", () => {
    const systems = [{ id: "wall", name: "VICP复合保温板外墙" }, { id: "roof", name: "VICP复合保温板屋面" }];
    expect(matchPublishedSystems("就用VICP复合保温板吧", systems, "EXTERNAL_WALL").map(item => item.id)).toEqual(["wall"]);
    expect(confirmsHeatTransferCoefficient("对，就是这个")).toBe(true);
    expect(confirmsHeatTransferCoefficient("不是")).toBe(false);
  });

  it("先问传热阻，确认后再问当量或分层，选定后不再问数字", () => {
    // 0.30 这种小数基本就是传热系数，不再反问一遍（反问会让客户多答一轮）
    expect(resistanceDialogueTurn("0.30", ["您好，麻烦您提供一下墙体的传热系数。"])).toBeNull();
    expect(resistanceDialogueTurn("是", ["您说的这个0.30，是不是传热系数？"]))
      .toBe("好的，传热系数记下了。接下来按当量计算，还是分层计算？");
    expect(resistanceDialogueTurn("当量", ["好，传热阻记下了。接下来按当量计算，还是分层计算？"]))
      .toBeNull();
  });

  it("条件齐了先问要不要对比，问过之后才生成方案", () => {
    const ready = computeTaskProgress({
      regionResolution: "RESOLVED",
      buildingType: "PUBLIC",
      confirmed: false,
      comparisonDecided: false,
      parts: [part()]
    });
    expect(ready.canEnterStep4).toBe(true);
    expect(ready.nextAsk?.kind).toBe("comparison");
    const asked = computeTaskProgress({
      regionResolution: "RESOLVED",
      buildingType: "PUBLIC",
      confirmed: false,
      comparisonDecided: true,
      parts: [part()]
    });
    expect(asked.nextAsk).toMatchObject({ kind: "confirm", step: 5 });
    expect(selectionNextAsk(asked.nextMissingFields, { cityMissing: false, typeMissing: false })?.choice).toBe(false);
  });

  it("推荐只留达标最薄档，超目标的去掉，优先级数字大的排前面", () => {
    const kept = keepThinnestCompliant([
      row({ id: "over", thicknessMm: 15, kValue: 0.35, priority: 9, product: "p1" }),
      row({ id: "thin", thicknessMm: 20, kValue: 0.28, priority: 1, product: "p1" }),
      row({ id: "thick", thicknessMm: 30, kValue: 0.22, priority: 1, product: "p1" }),
      row({ id: "higher", thicknessMm: 25, kValue: 0.24, priority: 4, product: "p2" })
    ], { targetK: 0.3, comparator: "LTE" });
    expect(kept.map(item => item.candidateId)).toEqual(["higher", "thin"]);
    // 该体系没有分层数据时的说明：只说「没有」，不再声称「已改用当量」（会混口径）
    expect(layeredFallbackNote).toContain("没有分层厚度数据");
  });
});
