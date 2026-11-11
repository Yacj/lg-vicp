import { describe, expect, it } from "vitest";
import { buildSolutionReportTitle, normalizeSolutionReportTitle, reportTitleCity, SOLUTION_REPORT_TITLE_MAX } from "./solution-report-title.js";

/**
 * 报告名称规则：以前所有报告都叫「保温系统方案报告」，列表里分不清。
 * 这组用例锁住「谁 + 哪 + 什么部位 + 用了什么体系」的拼法。
 */
describe("方案报告名称规则", () => {
  it("有项目名时以项目名开头，体系名放括号里", () => {
    expect(buildSolutionReportTitle({
      projectName: "滨江花园项目", regionCode: "江苏-南京市", buildingType: "PUBLIC", applicationPart: "EXTERNAL_WALL",
      systemNames: ["I型VICP预制混凝土保温外墙板"]
    })).toBe("滨江花园项目外墙保温系统方案报告（I型VICP预制混凝土保温外墙板）");
  });

  it("没有项目时用城市 + 建筑类型，并去掉气候区括注", () => {
    expect(buildSolutionReportTitle({
      regionName: "南京市（夏热冬冷A区）", buildingType: "PUBLIC", applicationPart: "EXTERNAL_WALL",
      systemNames: ["I型VICP薄抹灰外保温系统", "Ⅱ型VICP薄抹灰外保温系统"]
    })).toBe("南京市公共建筑外墙保温系统方案报告（2套体系）");
  });

  it("屋面部位与缺省条件都不编内容", () => {
    expect(buildSolutionReportTitle({ regionCode: "安徽-芜湖市", buildingType: "RESIDENTIAL", applicationPart: "ROOF" }))
      .toBe("芜湖市居住建筑屋面保温系统方案报告");
    expect(buildSolutionReportTitle({})).toBe("保温系统方案报告");
  });

  it("多套体系去重后按套数写，不把型号堆进标题", () => {
    expect(buildSolutionReportTitle({
      buildingType: "PUBLIC", applicationPart: "EXTERNAL_WALL",
      systemNames: ["I型VICP薄抹灰外保温系统", "I型VICP薄抹灰外保温系统", " ", null]
    })).toBe("公共建筑外墙保温系统方案报告（I型VICP薄抹灰外保温系统）");
  });

  it("超长截断，客户改过的名字只收敛空白与长度", () => {
    const long = buildSolutionReportTitle({ projectName: "某".repeat(40), applicationPart: "EXTERNAL_WALL", systemNames: ["很长".repeat(20)] });
    expect(long.length).toBeLessThanOrEqual(SOLUTION_REPORT_TITLE_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(normalizeSolutionReportTitle("  滨江   花园  ")).toBe("滨江 花园");
    expect(normalizeSolutionReportTitle(undefined)).toBe("");
  });

  it("地区编码取城市部分", () => {
    expect(reportTitleCity({ regionCode: "江苏-南京市" })).toBe("南京市");
    expect(reportTitleCity({ regionCode: "江苏-南京市", regionName: "南京市（夏热冬冷A区）" })).toBe("南京市");
  });
});

describe("方案报告文档接受规则生成的名称", () => {
  const base = {
    outputPolicy: "SOLUTION_SCHEME_V1" as const,
    generatedAt: new Date().toISOString(),
    generatedByName: "测试人",
    conversationId: "c-1",
    sections: [{ heading: "一、项目概况", paragraphs: ["依据客户确认条件编制。"] }],
    issues: [],
    provenance: {}
  };
  it("规则名称与客户自定义名称都能通过文档校验", async () => {
    const { solutionSchemeDocumentSchema } = await import("./solution-scheme-document.js");
    const ruleTitle = buildSolutionReportTitle({ projectName: "滨江花园项目", applicationPart: "EXTERNAL_WALL", systemNames: ["I型VICP薄抹灰外保温系统"] });
    expect(solutionSchemeDocumentSchema.parse({ ...base, title: ruleTitle }).title).toBe(ruleTitle);
    expect(solutionSchemeDocumentSchema.parse({ ...base, title: "客户自己起的名字" }).title).toBe("客户自己起的名字");
  });
  it("空名称仍然拒绝，避免出现无标题报告", async () => {
    const { solutionSchemeDocumentSchema } = await import("./solution-scheme-document.js");
    expect(() => solutionSchemeDocumentSchema.parse({ ...base, title: "  " })).toThrow();
  });
});
