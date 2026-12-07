import { describe, expect, it } from "vitest";
import { resolveBuildingType } from "../../shared/building-type.js";
import { groundComparator, selectionDeltaIsGrounded, selectionDeltaSchema, selectionPatchFromDelta } from "./selection-delta.js";

const message = "项目在杭州市，居住建筑，外墙 K 不超过 0.35，并和传统材料做对比";

describe("选型语义增量", () => {
  it("低于保持严格小于，不超过才是不大于", () => {
    expect(groundComparator("低于 0.3", "LTE")).toBe("LT");
    expect(groundComparator("不超过 0.35", "LT")).toBe("LTE");
    expect(groundComparator("小于等于 0.4", null)).toBe("LTE");
    expect(groundComparator("低于且不超过 0.3", "LTE")).toBeNull();
    expect(groundComparator("K<0.3", "LTE")).toBe("LT");
    expect(groundComparator("K<=0.3", "LT")).toBe("LTE");
    expect(groundComparator("K<0.3且K<=0.4", "LTE")).toBeNull();
  });

  it("证据必须是原话连续片段，正式 ID 不在合同里", () => {
    const delta = selectionDeltaSchema.parse({
      cityText: "杭州市",
      buildingTypeText: "居住建筑",
      comparisonRequested: true,
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: null, targetK: 0.35, comparator: "LTE", calculationMode: null, evidence: "外墙 K 不超过 0.35" }],
      evidence: "项目在杭州市，居住建筑，外墙 K 不超过 0.35，并和传统材料做对比"
    });
    expect(selectionDeltaIsGrounded(message, delta)).toBe(true);
    expect(selectionDeltaIsGrounded("另一句话", delta)).toBe(false);
    expect(selectionDeltaSchema.safeParse({ ...delta, systemId: "not-allowed" }).success).toBe(false);
  });

  it("部位词对不上就拒绝该增量", () => {
    const delta = selectionDeltaSchema.parse({
      cityText: null,
      buildingTypeText: null,
      comparisonRequested: null,
      parts: [{ applicationPart: "ROOF", systemText: null, targetK: 0.35, comparator: "LTE", calculationMode: null, evidence: "外墙 K 不超过 0.35" }],
      evidence: message
    });
    expect(selectionDeltaIsGrounded(message, delta)).toBe(false);
  });

  it("解析结果只写成后端补丁，不携带模型自造的体系 ID", () => {
    const delta = selectionDeltaSchema.parse({
      cityText: "杭州市",
      buildingTypeText: "居住",
      comparisonRequested: false,
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: "薄抹灰", targetK: 0.35, comparator: null, calculationMode: "EQUIVALENT", evidence: "外墙 K 不超过 0.35" }],
      evidence: message
    });
    const patch = selectionPatchFromDelta(delta, {
      regionCode: "浙江-杭州市",
      regionResolution: "RESOLVED",
      buildingType: "RESIDENTIAL",
      parts: [{ applicationPart: "EXTERNAL_WALL", systemScope: ["sys-1"], targetK: 0.35, calculationMode: "EQUIVALENT" }]
    });
    expect(patch.regionCode).toBe("浙江-杭州市");
    expect(patch.parts?.[0]).toMatchObject({ systemScope: ["sys-1"], targetKComparator: "LTE", targetKSource: "USER_INPUT" });
  });

  it("T03：一句话里的城市、公共建筑和两个部位 K 都能落地", () => {
    const spoken = "杭州办公楼，外墙和屋面都要，外墙 K≤0.30、屋面 K≤0.25，优先薄抹灰。";
    const delta = selectionDeltaSchema.parse({
      cityText: "杭州",
      buildingTypeText: "办公楼",
      comparisonRequested: null,
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemText: null, targetK: 0.3, comparator: null, calculationMode: null, evidence: "外墙 K≤0.30" },
        { applicationPart: "ROOF", systemText: null, targetK: 0.25, comparator: null, calculationMode: null, evidence: "屋面 K≤0.25" }
      ],
      evidence: "杭州办公楼，外墙和屋面都要，外墙 K≤0.30、屋面 K≤0.25"
    });
    expect(selectionDeltaIsGrounded(spoken, delta)).toBe(true);
    expect(resolveBuildingType("办公楼")).toMatchObject({ status: "RESOLVED", value: "PUBLIC", needsConfirmation: true });
    const patch = selectionPatchFromDelta(delta, {
      regionCode: null,
      regionResolution: "UNVERIFIED",
      buildingType: "PUBLIC",
      parts: [
        { applicationPart: "EXTERNAL_WALL", targetK: 0.3 },
        { applicationPart: "ROOF", targetK: 0.25 }
      ]
    });
    expect(patch.parts).toEqual([
      expect.objectContaining({ applicationPart: "EXTERNAL_WALL", targetK: 0.3, targetKComparator: "LTE" }),
      expect.objectContaining({ applicationPart: "ROOF", targetK: 0.25, targetKComparator: "LTE" })
    ]);
  });

  it("单部位追问改条件允许省略部位词，且兼容 .3 / 0.30 数值写法", () => {
    const followUp = "K 改成 .30";
    const delta = selectionDeltaSchema.parse({
      cityText: null,
      buildingTypeText: null,
      comparisonRequested: null,
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: null, targetK: 0.3, comparator: "LTE", calculationMode: null, evidence: "K 改成 .30" }],
      evidence: "K 改成 .30"
    });
    expect(selectionDeltaIsGrounded(followUp, delta)).toBe(false);
    expect(selectionDeltaIsGrounded(followUp, delta, { implicitPart: "EXTERNAL_WALL" })).toBe(true);
    expect(selectionDeltaIsGrounded(followUp, delta, { implicitPart: "ROOF" })).toBe(false);

    const wrongPartMsg = "屋面 K 改成 0.25";
    const wrongPartDelta = selectionDeltaSchema.parse({
      cityText: null,
      buildingTypeText: null,
      comparisonRequested: null,
      parts: [{ applicationPart: "EXTERNAL_WALL", systemText: null, targetK: 0.25, comparator: "LTE", calculationMode: null, evidence: "屋面 K 改成 0.25" }],
      evidence: "屋面 K 改成 0.25"
    });
    expect(selectionDeltaIsGrounded(wrongPartMsg, wrongPartDelta, { implicitPart: "EXTERNAL_WALL" })).toBe(false);
  });
});
