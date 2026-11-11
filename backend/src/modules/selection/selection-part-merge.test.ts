import { describe, expect, it } from "vitest";
import {
  emptySelectionTask,
  isValidTargetK,
  mergeSelectionPatch,
  partLabel,
  type SelectionTaskSnapshot
} from "./selection-part-merge.js";

/** 一个已齐备的双部位任务：外墙 K≤0.30（用户输入）、屋面 K≤0.25（标准带出） */
function twoPartTask(): SelectionTaskSnapshot {
  let counter = 0;
  const id = () => `part-${++counter}`;
  const { next } = mergeSelectionPatch(emptySelectionTask(), {
    regionCode: "浙江-杭州市",
    regionResolution: "RESOLVED",
    buildingType: "PUBLIC",
    parts: [
      { applicationPart: "EXTERNAL_WALL", systemScope: ["sys-a"], targetK: 0.3, targetKSource: "USER_INPUT", calculationMode: "EQUIVALENT" },
      { applicationPart: "ROOF", systemScope: ["sys-b"], targetK: 0.25, targetKSource: "STANDARD_DERIVED", calculationMode: "LAYERED" }
    ]
  }, id);
  return { ...next, parts: next.parts.map(part => ({ ...part, readiness: "READY" })) };
}

describe("任务初始化", () => {
  it("一次给出城市+类型+双部位，生成两个部位且互不干扰", () => {
    const task = twoPartTask();
    expect(task.parts).toHaveLength(2);
    expect(task.parts.map(part => part.applicationPart)).toEqual(["EXTERNAL_WALL", "ROOF"]);
    // 未显式给来源时，手输 K 记为 USER_INPUT，不得默认成标准带出
    expect(task.parts[0]?.targetKSource).toBe("USER_INPUT");
    expect(task.parts[1]?.targetKSource).toBe("STANDARD_DERIVED");
  });

  it("空任务 revision=1，没有部位", () => {
    expect(emptySelectionTask()).toMatchObject({ revision: 1, parts: [], comparisonRevision: 0 });
  });
});

describe("改城市（T19）", () => {
  it("全部部位失效；标准带出的 K 作废，用户输入的 K 保留但标复核", () => {
    const task = twoPartTask();
    const { next, invalidated, needsRecheck, warnings } = mergeSelectionPatch(task, {
      regionCode: "江苏-南京市",
      regionResolution: "RESOLVED"
    });
    expect(next.revision).toBe(task.revision + 1);
    expect(invalidated.map(item => item.applicationPart)).toEqual(["EXTERNAL_WALL", "ROOF"]);
    expect(invalidated.every(item => item.code === "REGION_CHANGED")).toBe(true);

    const wall = next.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const roof = next.parts.find(part => part.applicationPart === "ROOF")!;
    // 用户自输入 K 保留 + 需复核
    expect(wall.targetK).toBe(0.3);
    expect(wall.targetKNeedsRecheck).toBe(true);
    expect(needsRecheck.some(item => item.partId === wall.id)).toBe(true);
    // 标准带出的 K 必须作废，不能当成新城市的结论
    expect(roof.targetK).toBeNull();
    expect(roof.targetKSource).toBeNull();
    expect(warnings.some(text => text.includes("已作废"))).toBe(true);
    // 体系选择不属于城市决定，保留
    expect(roof.systemScope).toEqual(["sys-b"]);
  });

  it("城市未实际变化时不升版本（幂等）", () => {
    const task = twoPartTask();
    const { next, changed, invalidated } = mergeSelectionPatch(task, { regionCode: "浙江-杭州市", regionResolution: "RESOLVED" });
    expect(changed).toBe(false);
    expect(next.revision).toBe(task.revision);
    expect(invalidated).toEqual([]);
  });
});

describe("改建筑类型（T20）", () => {
  it("全部部位失效但城市与 K 都保留，只标复核", () => {
    const task = twoPartTask();
    const { next, invalidated, needsRecheck } = mergeSelectionPatch(task, { buildingType: "RESIDENTIAL" });
    expect(next.buildingType).toBe("RESIDENTIAL");
    expect(next.regionCode).toBe("浙江-杭州市");
    expect(invalidated.every(item => item.code === "BUILDING_TYPE_CHANGED")).toBe(true);
    expect(next.parts.every(part => part.targetK != null)).toBe(true);
    expect(next.parts.every(part => part.targetKNeedsRecheck)).toBe(true);
    expect(needsRecheck).toHaveLength(2);
  });
});

describe("只改一个部位（T21）", () => {
  it("改外墙 K 只失效外墙，屋面条件与就绪度完全不动", () => {
    const task = twoPartTask();
    const roofBefore = task.parts.find(part => part.applicationPart === "ROOF")!;
    const { next, invalidated } = mergeSelectionPatch(task, {
      parts: [{ applicationPart: "EXTERNAL_WALL", targetK: 0.25 }]
    });
    const wall = next.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const roof = next.parts.find(part => part.applicationPart === "ROOF")!;
    expect(wall.targetK).toBe(0.25);
    expect(wall.readiness).toBe("INCOMPLETE");
    expect(invalidated).toHaveLength(1);
    expect(invalidated[0]?.applicationPart).toBe("EXTERNAL_WALL");
    expect(roof).toEqual(roofBefore);
  });

  it("改屋面体系不影响外墙", () => {
    const task = twoPartTask();
    const wallBefore = task.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const { next, invalidated } = mergeSelectionPatch(task, {
      parts: [{ applicationPart: "ROOF", systemScope: ["sys-c"] }]
    });
    expect(invalidated.map(item => item.code)).toEqual(["SYSTEM_CHANGED"]);
    expect(invalidated[0]?.applicationPart).toBe("ROOF");
    expect(next.parts.find(part => part.applicationPart === "EXTERNAL_WALL")).toEqual(wallBefore);
  });

  it("只改计算方法也独立失效，且不误伤目标 K", () => {
    const task = twoPartTask();
    const { next, invalidated } = mergeSelectionPatch(task, {
      parts: [{ applicationPart: "EXTERNAL_WALL", calculationMode: "LAYERED" }]
    });
    expect(invalidated.map(item => item.code)).toEqual(["CALC_MODE_CHANGED"]);
    const wall = next.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    expect(wall.calculationMode).toBe("LAYERED");
    expect(wall.targetK).toBe(0.3);
  });
});

describe("部位增删与对比意图", () => {
  it("新增部位只增加行，不失效已有部位", () => {
    const task = twoPartTask();
    const { next, invalidated } = mergeSelectionPatch(task, {
      parts: [{ applicationPart: "EXTERNAL_WALL" }]
    });
    // 已存在的部位不重复新增
    expect(next.parts).toHaveLength(2);
    expect(invalidated).toEqual([]);
  });

  it("删除部位后其余部位保持原状", () => {
    const task = twoPartTask();
    const wallBefore = task.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const { next, changed } = mergeSelectionPatch(task, { removeParts: ["ROOF"] });
    expect(changed).toBe(true);
    expect(next.parts).toHaveLength(1);
    expect(next.parts[0]).toEqual(wallBefore);
  });

  it("T16：先提出对比后，只补城市也不会把对比意图清掉", () => {
    const { next: asked } = mergeSelectionPatch(emptySelectionTask(), { comparisonRequested: true });
    const { next } = mergeSelectionPatch(asked, { regionCode: "浙江-杭州市", regionResolution: "RESOLVED" });
    expect(next.comparisonRequested).toBe(true);
    expect(next.comparisonRevision).toBe(1);
  });

  it("T17：取消对比只升对比修订，不改已有部位", () => {
    const task = twoPartTask();
    const asked = mergeSelectionPatch(task, { comparisonRequested: true }).next;
    const roofBefore = asked.parts.find(part => part.applicationPart === "ROOF");
    const { next, invalidated } = mergeSelectionPatch(asked, { comparisonRequested: false });
    expect(next.comparisonRequested).toBe(false);
    expect(next.comparisonRevision).toBe(asked.comparisonRevision + 1);
    expect(invalidated).toEqual([]);
    expect(next.parts.find(part => part.applicationPart === "ROOF")).toEqual(roofBefore);
  });

  it("对比意图开关只升对比修订，不动部位条件", () => {
    const task = twoPartTask();
    const { next, invalidated } = mergeSelectionPatch(task, {
      parts: [{ applicationPart: "EXTERNAL_WALL", targetK: 0.3 }],
      comparisonRequested: true
    });
    expect(next.comparisonRequested).toBe(true);
    expect(next.comparisonRevision).toBe(1);
    // 未被要求失效的部位保持就绪
    expect(next.parts.find(part => part.applicationPart === "ROOF")?.readiness).toBe("READY");
    expect(invalidated.every(item => item.applicationPart === "EXTERNAL_WALL")).toBe(true);
  });
});

describe("输入校验", () => {
  it("目标 K 必须是有限正数，非法值直接报错而不是静默修正", () => {
    expect(isValidTargetK(0.3)).toBe(true);
    expect(isValidTargetK(0)).toBe(false);
    expect(isValidTargetK(-1)).toBe(false);
    expect(isValidTargetK(Number.NaN)).toBe(false);
    expect(isValidTargetK(Number.POSITIVE_INFINITY)).toBe(false);
    const task = twoPartTask();
    expect(() => mergeSelectionPatch(task, { parts: [{ applicationPart: "EXTERNAL_WALL", targetK: -0.1 }] })).toThrow(/大于 0/);
  });

  it("清空目标 K 时来源一起清空，避免留下无 K 却有来源的矛盾状态", () => {
    const task = twoPartTask();
    const { next } = mergeSelectionPatch(task, { parts: [{ applicationPart: "EXTERNAL_WALL", targetK: null }] });
    const wall = next.parts.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    expect(wall.targetK).toBeNull();
    expect(wall.targetKSource).toBeNull();
  });

  it("部位名称可读化，用于提示文案", () => {
    expect(partLabel("EXTERNAL_WALL")).toBe("外墙");
    expect(partLabel("ROOF")).toBe("屋面");
  });
});
