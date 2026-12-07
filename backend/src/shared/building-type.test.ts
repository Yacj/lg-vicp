import { describe, expect, it } from "vitest";
import { buildingTypeQuestion, resolveBuildingType } from "./building-type.js";

describe("建筑类型解析（居住 / 公共）", () => {
  it("正式名称直接命中，不需要确认", () => {
    expect(resolveBuildingType("居住建筑")).toMatchObject({ status: "RESOLVED", value: "RESIDENTIAL", matchedBy: "NAME", needsConfirmation: false });
    // 「公共建筑」按甲方提问口径归一，规则里标的是 CUSTOMER_WORDING（见 building-type.ts 注释）
    expect(resolveBuildingType("公共建筑")).toMatchObject({ status: "RESOLVED", value: "PUBLIC", matchedBy: "CUSTOMER_WORDING", needsConfirmation: false });
  });

  it("甲方口径：民用走居住类，公用在口语里等同公共", () => {
    expect(resolveBuildingType("民用")).toMatchObject({ status: "RESOLVED", value: "RESIDENTIAL", matchedBy: "CUSTOMER_WORDING" });
    expect(resolveBuildingType("公用建筑")).toMatchObject({ status: "RESOLVED", value: "PUBLIC", matchedBy: "CUSTOMER_WORDING" });
    expect(resolveBuildingType("公建")).toMatchObject({ status: "RESOLVED", value: "PUBLIC" });
  });

  it("办公楼默认识别为公共建筑，但标记需要用户确认可修改", () => {
    expect(resolveBuildingType("办公楼")).toMatchObject({ status: "RESOLVED", value: "PUBLIC", needsConfirmation: true });
    expect(resolveBuildingType("成都自住的房子")).toMatchObject({ status: "RESOLVED", value: "RESIDENTIAL" });
    expect(resolveBuildingType("武汉老小区")).toMatchObject({ status: "RESOLVED", value: "RESIDENTIAL" });
  });

  it("「民用建筑」是父类，必须追问而不是硬塞成居住", () => {
    expect(resolveBuildingType("民用建筑")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "PARENT_CATEGORY" });
    expect(resolveBuildingType("杭州民用建筑")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "PARENT_CATEGORY" });
  });

  it("工业类明确超出第一版范围，不猜成公共建筑", () => {
    expect(resolveBuildingType("厂房")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "OUT_OF_SCOPE" });
    expect(resolveBuildingType("工业建筑")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "OUT_OF_SCOPE" });
  });

  it("没听懂时不猜，交给引导", () => {
    expect(resolveBuildingType("")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "UNKNOWN" });
    expect(resolveBuildingType("随便")).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "UNKNOWN" });
    expect(resolveBuildingType(null)).toMatchObject({ status: "NEEDS_FOLLOW_UP", reason: "UNKNOWN" });
  });

  it("长词优先：「住宅建筑」不会被「住宅」以外的规则抢走", () => {
    expect(resolveBuildingType("住宅建筑")).toMatchObject({ status: "RESOLVED", value: "RESIDENTIAL", matchedBy: "NAME" });
    expect(resolveBuildingType("商业综合体")).toMatchObject({ status: "RESOLVED", value: "PUBLIC", needsConfirmation: true });
  });

  it("引导话术按缺失项变化，用助手口吻而不是系统诉求", () => {
    expect(buildingTypeQuestion({ city: true, buildingType: true }))
      .toBe("麻烦说明项目在哪个城市、是居住（民用住宅）还是公共建筑，以便更好地为您推荐。");
    expect(buildingTypeQuestion({ city: true, buildingType: false }))
      .toBe("为了给您更好的推荐，麻烦说明一下项目所在的城市。");
    expect(buildingTypeQuestion({ city: false, buildingType: true }))
      .toBe("这个项目是居住（民用住宅），还是公共建筑？");
  });
});
