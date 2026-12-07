import { describe, expect, it } from "vitest";
import { computeTaskProgress, isPartRequirementsComplete, type SelectionPartProgressInput } from "./selection-task-progress.js";

const part = (overrides: Partial<SelectionPartProgressInput> = {}): SelectionPartProgressInput => ({
  partId: "part-wall",
  applicationPart: "EXTERNAL_WALL",
  systemScope: ["sys-1"],
  targetK: 0.3,
  targetKSource: "USER_INPUT",
  calculationMode: "EQUIVALENT",
  readiness: "READY",
  modeCandidates: ["EQUIVALENT"],
  ...overrides
});

const task = (overrides: Partial<Parameters<typeof computeTaskProgress>[0]> = {}) => computeTaskProgress({
  regionResolution: "RESOLVED",
  buildingType: "PUBLIC",
  parts: [part()],
  confirmed: false,
  ...overrides
});

describe("五步进度与缺失字段", () => {
  it("T01：城市与建筑类型都缺时停在第 1 步，不进入推荐", () => {
    const progress = task({ regionResolution: null, buildingType: null });
    expect(progress.currentStep).toBe(1);
    expect(progress.canEnterStep4).toBe(false);
    expect(progress.nextMissingFields.map(item => item.field)).toEqual(["region", "buildingType"]);
  });

  it("T02：只有城市时只追问建筑类型，不重复问城市", () => {
    const progress = task({ buildingType: null });
    expect(progress.currentStep).toBe(1);
    expect(progress.nextMissingFields.filter(item => item.step === 1).map(item => item.field)).toEqual(["buildingType"]);
  });

  it("T04：地名多义时必须先确认，不能当作已解析", () => {
    const progress = task({ regionResolution: "AMBIGUOUS" });
    expect(progress.currentStep).toBe(1);
    expect(progress.canEnterStep4).toBe(false);
    expect(progress.nextMissingFields.some(item => item.field === "region" && item.blocking)).toBe(true);
  });

  it("超出 337 条映射的城市不阻断流程，但提示气候区与限值待核验", () => {
    const progress = task({ regionResolution: "UNVERIFIED" });
    expect(progress.nextMissingFields).toContainEqual(expect.objectContaining({ field: "region", blocking: false }));
  });

  it("未选部位时停在第 2 步", () => {
    const progress = task({ parts: [] });
    expect(progress.currentStep).toBe(2);
    expect(progress.nextMissingFields.some(item => item.field === "applicationPart")).toBe(true);
  });

  it("T06：外墙缺目标 K 时整个任务不得进入第 4 步与确认", () => {
    const progress = task({
      parts: [part({ partId: "wall", targetK: null, targetKSource: null, readiness: "INCOMPLETE" }), part({ partId: "roof", applicationPart: "ROOF", targetK: 0.25 })]
    });
    expect(progress.currentStep).toBe(3);
    expect(progress.canEnterStep4).toBe(false);
    expect(progress.canConfirm).toBe(false);
    expect(progress.nextMissingFields).toContainEqual(expect.objectContaining({ step: 3, partId: "wall", field: "targetK", blocking: true }));
    // 屋面条件已齐备，不得因为外墙缺项而反向清空或重复追问
    expect(progress.nextMissingFields.some(item => item.partId === "roof")).toBe(false);
  });

  it("全部部位目标 K 齐备后才允许进入第 4 步", () => {
    const progress = task({
      parts: [part({ partId: "wall" }), part({ partId: "roof", applicationPart: "ROOF", targetK: 0.25 })]
    });
    expect(progress.canEnterStep4).toBe(true);
    expect(progress.currentStep).toBe(5); // 已可确认，仅剩确认动作
    expect(progress.nextMissingFields).toContainEqual(expect.objectContaining({ step: 5, field: "confirm", blocking: false }));
  });

  it("T11：传热阻记下之后必须再问当量还是分层", () => {
    const progress = task({ parts: [part({ calculationMode: null, modeCandidates: ["EQUIVALENT", "LAYERED"] })] });
    expect(progress.currentStep).toBe(3);
    expect(progress.nextAsk?.kind).toBe("calculationMode");
    expect(progress.nextAsk?.text).toMatch(/当量/);
    expect(progress.nextAsk?.text).toMatch(/分层/);
    expect(progress.nextAsk?.text).not.toMatch(/传热阻是多少/);
    expect(isPartRequirementsComplete(part({ calculationMode: null, modeCandidates: ["EQUIVALENT", "LAYERED"] }))).toBe(false);
    expect(isPartRequirementsComplete(part({ calculationMode: null, modeCandidates: ["LAYERED"] }))).toBe(false);
  });

  it("传热阻问句只问数字，不把后面步骤提前说出来", () => {
    const progress = task({ parts: [part({ targetK: null, targetKSource: null, calculationMode: null })] });
    expect(progress.nextAsk?.kind).toBe("targetK");
    expect(progress.nextAsk?.text).toMatch(/传热系数/);
    expect(progress.nextAsk?.text).not.toMatch(/当量|分层|推荐|例如|0\.30/);
  });

  it("T13：无符合项仍算得出结论，不阻断确认流程，但不产生推荐", () => {
    const progress = task({ parts: [part({ readiness: "NO_MATCH" })] });
    expect(progress.canEnterStep4).toBe(true);
    expect(progress.canConfirm).toBe(true);
    expect(progress.blockedPartIds).toEqual([]);
  });

  it("T19 / T21：单部位失效只影响该部位，其他部位不被牵连", () => {
    const progress = task({
      parts: [
        part({ partId: "wall", readiness: "INVALIDATED" }),
        part({ partId: "roof", applicationPart: "ROOF", targetK: 0.25, readiness: "READY" })
      ]
    });
    expect(progress.blockedPartIds).toEqual(["wall"]);
    expect(progress.canConfirm).toBe(false);
    expect(progress.nextMissingFields.some(item => item.partId === "roof")).toBe(false);
    expect(progress.currentStep).toBe(4);
  });

  it("墙体和屋面都缺传热系数时，先问墙体", () => {
    const progress = task({
      parts: [
        part({ partId: "roof", applicationPart: "ROOF", targetK: null, targetKSource: null, readiness: "INCOMPLETE" }),
        part({ partId: "wall", targetK: null, targetKSource: null, readiness: "INCOMPLETE" })
      ]
    });
    expect(progress.nextAsk).toMatchObject({ kind: "targetK", partId: "wall", choice: false });
  });

  it("还没问过对比时，先问对比，再让选型号或生成方案", () => {
    const pending = task({ comparisonDecided: false, parts: [part({ readiness: "INCOMPLETE" })] });
    expect(pending.canEnterStep4).toBe(true);
    expect(pending.currentStep).toBe(4);
    expect(pending.nextAsk).toMatchObject({ kind: "comparison", choice: false });

    const ready = task({ comparisonDecided: false });
    expect(ready.canConfirm).toBe(true);
    expect(ready.nextAsk?.kind).toBe("comparison");

    const asked = task({ comparisonDecided: true });
    expect(asked.nextAsk).toMatchObject({ kind: "confirm", choice: false, step: 5 });
  });

  it("确认后第 5 步不再提示确认动作", () => {
    const progress = task({ confirmed: true });
    expect(progress.currentStep).toBe(5);
    expect(progress.nextMissingFields.some(item => item.field === "confirm")).toBe(false);
  });
});
