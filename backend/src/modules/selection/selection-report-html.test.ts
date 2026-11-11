import { describe, expect, it } from "vitest";
import { renderVicpSelectionHtml } from "./selection-report-html.js";

describe("智能选型综合报告", () => {
  it("没有对比请求时不输出对比章，也不出现反推的构造 K", () => {
    const html = renderVicpSelectionHtml({
      requirements: { regionName: "杭州市", buildingType: "RESIDENTIAL" },
      parts: [{ applicationPart: "EXTERNAL_WALL", systemName: "系统甲", targetK: 0.35, targetKComparator: "LTE", calculationMode: "EQUIVALENT", warnings: [] }],
      comparison: null
    });
    expect(html).toContain("杭州市");
    expect(html).toContain("0.35");
    expect(html).not.toContain("传统材料对比");
    expect(html).not.toContain("等效传热系数");
  });

  it("有对比行时保留免责声明", () => {
    const html = renderVicpSelectionHtml({
      requirements: { buildingType: "PUBLIC" },
      parts: [],
      comparison: {
        requested: true,
        disclaimer: "厚度倍数仅为甲方参考，不能折算成构造传热系数 K",
        rows: [{ materialName: "岩棉", lambdaText: "未核验", thicknessRatioText: "甲方参考倍数未提供", combustionGrade: "未知" }]
      }
    });
    expect(html).toContain("传统材料对比");
    expect(html).toContain("不能折算成构造传热系数 K");
    expect(html).toContain("岩棉");
  });
});
