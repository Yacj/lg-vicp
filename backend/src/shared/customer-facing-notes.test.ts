import { describe, expect, it } from "vitest";
import { stripInternalReviewNotes } from "./customer-facing-notes.js";

/**
 * 线上截图里出现过这串给录入人员看的备注，客户看不懂也不知道该做什么：
 *   「按原文字形抄录，请人工核对」「页次与当前 pageLabel 不一致」「印刷页码暂无法确定」
 *   「已留空，请核对原图页脚」
 * 这里锁住：备注被剔掉，真正的资料信息（来源栏目、内外表面换热阻）保留。
 */
const SAMPLE = [
  "外墙F1-1 · 来源栏目：外墙主断面／传热阻R（(m²·K)/W）。来源名称按原稿保留。",
  "",
  "注：内表面换热阻0.11(m²·K)/W，外表面换热阻0.04(m²·K)/W。",
  "",
  '图集号栏原文为“J/CABEE 26J702”，按原文字形抄录，请人工核对。',
  "",
  '图签“页次”栏原文为59，与当前pageLabel 39不一致，请人工核对。',
  "",
  "印刷页码暂无法确定，可查看完整原页。",
  "",
  "印刷页码缺少一致原文字形或与标题混淆，已留空，请核对原图页脚",
  "",
  "外墙F1-2 · 来源栏目：外墙主断面／传热阻R（(m²·K)/W）。"
].join("\n");

describe("客户回答里的内部核验备注", () => {
  it("剔掉给录入人员看的备注", () => {
    const cleaned = stripInternalReviewNotes(SAMPLE);
    expect(cleaned).not.toContain("请人工核对");
    expect(cleaned).not.toContain("pageLabel");
    expect(cleaned).not.toContain("印刷页码暂无法确定");
    expect(cleaned).not.toContain("已留空");
  });

  it("保留真正的资料信息", () => {
    const cleaned = stripInternalReviewNotes(SAMPLE);
    expect(cleaned).toContain("外墙F1-1 · 来源栏目");
    expect(cleaned).toContain("内表面换热阻0.11");
    expect(cleaned).toContain("外墙F1-2 · 来源栏目");
  });

  it("不会留下连续空行", () => {
    const cleaned = stripInternalReviewNotes(SAMPLE);
    expect(cleaned).not.toMatch(/\n{3,}/);
  });

  it("正常回答原样返回", () => {
    const normal = "外墙A1-3 在 40mm 时 K=0.48，来源为《建筑外墙热工计算参考选用表》第12页。";
    expect(stripInternalReviewNotes(normal)).toBe(normal);
  });
});
