import { describe, expect, it } from "vitest";
import {
  buildTitleSuggestions,
  collectPageSignals,
  normalizeConstructionCode,
  normalizeSpecClass,
  systemNameFromTitle,
  tidyTitleText,
  titleFromPageText
} from "./knowledge-page-title-fill.service.js";

const OPTIONS = [
  { systemName: "I型VICP薄抹灰外保温系统", codes: ["A1-1", "A1-2", "A1-3", "A1-4"] },
  { systemName: "Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统", codes: ["外墙A1-1", "外墙A1-2", "外墙A1-3"] },
  { systemName: "Ⅲ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统", codes: ["外墙A1-3", "外墙A1-4"] },
  { systemName: "Ⅱ型VICP复合加气混凝土板墙体系统", codes: ["外墙G2-1", "外墙G2-2"] },
  { systemName: "I型VICP屋面保温系统", codes: [] },
  { systemName: "Ⅱ型VICP屋面保温系统", codes: [] }
];

describe("normalizeConstructionCode", () => {
  it("去掉部位前缀并统一符号", () => {
    expect(normalizeConstructionCode("外墙A1-3")).toBe("A1-3");
    expect(normalizeConstructionCode("ａ１＝３")).toBe("A1-3");
    expect(normalizeConstructionCode(" 屋面 D4－1 ")).toBe("D4-1");
  });
});

describe("normalizeSpecClass", () => {
  it("把罗马数字写法归一", () => {
    expect(normalizeSpecClass("Ⅱ")).toBe("II");
    expect(normalizeSpecClass("Ⅲ型")).toBe("III");
    expect(normalizeSpecClass("I型")).toBe("I");
    expect(normalizeSpecClass(null)).toBeNull();
  });
});

describe("titleFromPageText", () => {
  it("从原文首行取出表标题", () => {
    expect(titleFromPageText("建筑外墙热工计算参考选用表（Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统）\n编号 | 构造简图"))
      .toEqual({
        title: "建筑外墙热工计算参考选用表（Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统）",
        systemName: "Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统"
      });
  });

  it("修正 VIPC 这类 OCR 字符错", () => {
    expect(titleFromPageText("建筑外墙热工计算参考选用表（I型超低能耗建筑用VIPC薄抹灰外保温系统）")?.title)
      .toBe("建筑外墙热工计算参考选用表（I型超低能耗建筑用VICP薄抹灰外保温系统）");
  });

  it("没有表标题时返回空", () => {
    expect(titleFromPageText("编号 构造层 分层厚度")).toBeNull();
    expect(titleFromPageText(null)).toBeNull();
  });
});

describe("tidyTitleText / systemNameFromTitle", () => {
  it("统一括号并保留原文信息", () => {
    expect(tidyTitleText("建筑外墙热工计算参考选用表(II型VICP屋面保温系统)")).toBe("建筑外墙热工计算参考选用表（II型VICP屋面保温系统）");
  });

  it("从标题里取出体系名", () => {
    expect(systemNameFromTitle("建筑屋面热工计算参考选用表（II型VICP屋面保温系统）")).toBe("II型VICP屋面保温系统");
    expect(systemNameFromTitle("建筑外墙热工计算参考选用表")).toBeNull();
  });
});

describe("collectPageSignals", () => {
  it("构造编号为空时从体系名里取编号", () => {
    const signals = collectPageSignals({
      systems: [
        { constructionCode: "", systemName: "外墙A1-3", specClass: "III" },
        { constructionCode: "", systemName: "外墙A1-4", specClass: "III" }
      ],
      parsedText: "建筑外墙热工计算参考选用表（III型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统）"
    });
    expect(signals.codes.sort()).toEqual(["A1-3", "A1-4"]);
    expect(signals.specClass).toBe("III");
    expect(signals.applicationPart).toBe("WALL");
  });

  it("屋面页按体系名判断部位", () => {
    const signals = collectPageSignals({
      systems: [{ constructionCode: "", systemName: "平屋面（正置，级防水）", specClass: "II" }],
      parsedText: "建筑屋面热工计算参考选用表（II型VICP屋面保温系统）"
    });
    expect(signals.applicationPart).toBe("ROOF");
  });
});

describe("buildTitleSuggestions", () => {
  it("原文标题优先，且置信度为高", () => {
    const signals = collectPageSignals({
      systems: [{ constructionCode: "外墙G2-1", systemName: "外墙G2-1", specClass: "II" }],
      parsedText: "建筑外墙热工计算参考选用表（Ⅱ型VICP复合加气混凝土板墙体系统）"
    });
    const suggestions = buildTitleSuggestions(signals, OPTIONS);
    expect(suggestions[0]).toMatchObject({ source: "PAGE_TEXT", confidence: "HIGH" });
    expect(suggestions[0]!.title).toContain("复合加气混凝土板墙体系统");
  });

  it("没有原文标题时按构造编号反查体系", () => {
    const signals = collectPageSignals({
      systems: [{ constructionCode: "外墙G2-1", systemName: "外墙G2-1", specClass: "II" }]
    });
    const suggestions = buildTitleSuggestions(signals, OPTIONS);
    expect(suggestions[0]).toMatchObject({
      source: "SYSTEM_MATCH",
      systemName: "Ⅱ型VICP复合加气混凝土板墙体系统"
    });
    expect(suggestions[0]!.title).toBe("建筑外墙热工计算参考选用表（Ⅱ型VICP复合加气混凝土板墙体系统）");
  });

  it("编号对不上时退回按体系类型匹配（屋面页）", () => {
    const signals = collectPageSignals({
      systems: [{ constructionCode: "", systemName: "平屋面（倒置，级防水）", specClass: "II" }],
      parsedText: null
    });
    const suggestions = buildTitleSuggestions(signals, OPTIONS);
    expect(suggestions[0]?.systemName).toBe("Ⅱ型VICP屋面保温系统");
  });

  it("同一套体系不会同时出现在原文候选和编号候选里", () => {
    const signals = collectPageSignals({
      systems: [{ constructionCode: "外墙A1-1", systemName: "外墙A1-1", specClass: "II" }],
      parsedText: "建筑外墙热工计算参考选用表（Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统）"
    });
    const names = buildTitleSuggestions(signals, OPTIONS).map(item => item.systemName);
    expect(new Set(names).size).toBe(names.length);
  });
});
