import { describe, expect, it } from "vitest";
import { buildRegionCode, normalizeRegionText, resolveRegion, splitRegionText, stripAdminSuffix, type RegionLike } from "./region-resolver.js";

/** 取自甲方原表的真实行，只补短名，用于验证解析行为 */
const regions: RegionLike[] = [
  { code: "浙江-杭州市", name: "杭州市", shortName: "杭州", provinceName: "浙江", climateZoneCode: "3A" },
  { code: "北京-北京市", name: "北京市", shortName: "北京", provinceName: "北京", climateZoneCode: "2B" },
  { code: "辽宁-朝阳市", name: "朝阳市", shortName: "朝阳", provinceName: "辽宁", climateZoneCode: "2A" },
  { code: "贵州-黔西南布依族苗族自治州", name: "黔西南布依族苗族自治州", provinceName: "贵州", climateZoneCode: "5A", aliases: ["黔西南"] },
  { code: "新疆-伊犁哈萨克自治州", name: "伊犁哈萨克自治州", provinceName: "新疆", climateZoneCode: "2A" }
];

describe("地区编码与归一化", () => {
  it("编码 = 省份简称-官方全名，最长组合不超字段宽度", () => {
    expect(buildRegionCode("浙江", "杭州市")).toBe("浙江-杭州市");
    const longest = buildRegionCode("贵州", "黔西南布依族苗族自治州");
    expect(longest).toBe("贵州-黔西南布依族苗族自治州");
    expect(longest.length).toBe(14);
  });

  it("去空白、全角转半角；后缀剥离只用于匹配", () => {
    expect(normalizeRegionText(" 杭 州 市 ")).toBe("杭州市");
    expect(stripAdminSuffix("杭州市")).toBe("杭州");
    // 只剥「自治州」三个字，保留民族名：长名城市的短名应在导入时显式维护，不靠规则硬猜
    expect(stripAdminSuffix("黔西南布依族苗族自治州")).toBe("黔西南布依族苗族");
    expect(stripAdminSuffix("大兴安岭地区")).toBe("大兴安岭");
  });

  it("拆分「浙江省 · 杭州市」这类拼接串", () => {
    expect(splitRegionText("浙江省 · 杭州市")).toEqual(["浙江省", "杭州市"]);
    expect(splitRegionText("浙江/杭州")).toEqual(["浙江", "杭州"]);
  });
});

describe("地区解析三态", () => {
  it("官方全名唯一命中，不需要二次确认", () => {
    const result = resolveRegion("杭州市", regions);
    expect(result).toMatchObject({ status: "RESOLVED", code: "浙江-杭州市", matchedBy: "NAME", needsConfirmation: false, climateZoneCode: "3A" });
  });

  it("编码可直接解析，历史引用不受界面文案影响", () => {
    expect(resolveRegion("北京-北京市", regions)).toMatchObject({ status: "RESOLVED", code: "北京-北京市", matchedBy: "CODE" });
  });

  it("「浙江省 · 杭州市」按末段解析成功", () => {
    expect(resolveRegion("浙江省 · 杭州市", regions)).toMatchObject({ status: "RESOLVED", code: "浙江-杭州市", matchedBy: "NAME" });
  });

  it("短名命中但要二次确认：说「杭州」不等于确认了「杭州市」", () => {
    const result = resolveRegion("杭州", regions);
    expect(result).toMatchObject({ status: "RESOLVED", code: "浙江-杭州市", matchedBy: "SHORT_NAME", needsConfirmation: true });
  });

  it("「朝阳」只匹配到辽宁朝阳市，但标记需要确认（也可能是北京朝阳区）", () => {
    const result = resolveRegion("朝阳", regions);
    expect(result).toMatchObject({ status: "RESOLVED", code: "辽宁-朝阳市", needsConfirmation: true });
    // 关键：不得因为北京有「朝阳区」就把北京也塞进候选，也不得反向错配
    expect((result as { code?: string }).code).not.toBe("北京-北京市");
  });

  it("别名命中同样需要确认", () => {
    expect(resolveRegion("黔西南", regions)).toMatchObject({ status: "RESOLVED", code: "贵州-黔西南布依族苗族自治州", matchedBy: "ALIAS", needsConfirmation: true });
  });

  it("无法核验时保留原文，不猜气候区", () => {
    const result = resolveRegion("曼哈顿", regions);
    expect(result).toEqual({ status: "UNVERIFIED", normalizedInput: "曼哈顿" });
  });

  it("空输入为无法核验，不是默认北京", () => {
    expect(resolveRegion("   ", regions)).toEqual({ status: "UNVERIFIED", normalizedInput: "" });
    expect(resolveRegion(null, regions)).toEqual({ status: "UNVERIFIED", normalizedInput: "" });
  });

  it("同名城市返回 AMBIGUOUS 并给出候选，不自动取第一个", () => {
    const duplicated: RegionLike[] = [
      { code: "甲省-同名市", name: "同名市", provinceName: "甲省", climateZoneCode: "2A" },
      { code: "乙省-同名市", name: "同名市", provinceName: "乙省", climateZoneCode: "3A" }
    ];
    const result = resolveRegion("同名市", duplicated);
    expect(result.status).toBe("AMBIGUOUS");
    expect(result.status === "AMBIGUOUS" ? result.candidates.map(item => item.code) : []).toEqual(["甲省-同名市", "乙省-同名市"]);
  });
});

describe("地名变更与撤并（历史引用必须仍可解析）", () => {
  const merged: RegionLike[] = [
    { code: "山东-济南市", name: "济南市", provinceName: "山东", climateZoneCode: "2B" },
    { code: "山东-莱芜市", name: "莱芜市", provinceName: "山东", climateZoneCode: "2B", lifecycle: "MERGED", supersededByCode: "山东-济南市" },
    { code: "湖北-襄阳市", name: "襄阳市", provinceName: "湖北", climateZoneCode: "3A" },
    { code: "湖北-襄樊市", name: "襄樊市", provinceName: "湖北", climateZoneCode: "3A", lifecycle: "RENAMED", supersededByCode: "湖北-襄阳市" }
  ];

  it("撤并城市解析到后继城市，并标注来源", () => {
    const result = resolveRegion("莱芜市", merged);
    expect(result).toMatchObject({ status: "RESOLVED", code: "山东-济南市", redirectedFrom: "山东-莱芜市" });
  });

  it("改名城市用旧编码引用时解析到新城市", () => {
    const result = resolveRegion("湖北-襄樊市", merged);
    expect(result).toMatchObject({ status: "RESOLVED", code: "湖北-襄阳市", redirectedFrom: "湖北-襄樊市" });
  });

  it("显式重定向表也能兜底旧码", () => {
    const result = resolveRegion("OLD-CODE", merged, [{ oldCode: "OLD-CODE", newCode: "山东-济南市" }]);
    expect(result).toMatchObject({ status: "RESOLVED", code: "山东-济南市", matchedBy: "REDIRECT", redirectedFrom: "OLD-CODE" });
  });

  it("重定向成环时不死循环，返回当前行", () => {
    const cyclic: RegionLike[] = [
      { code: "A", name: "甲市", provinceName: "甲", supersededByCode: "B", lifecycle: "MERGED" },
      { code: "B", name: "乙市", provinceName: "乙", supersededByCode: "A", lifecycle: "MERGED" }
    ];
    const result = resolveRegion("A", cyclic);
    expect(result.status).toBe("RESOLVED");
  });
});
