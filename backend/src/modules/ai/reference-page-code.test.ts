import "dotenv/config";
import { describe, expect, it } from "vitest";
import { normalizeConstructionCode } from "./ai-reference-pages.service.js";

/**
 * 线上事故：当前第 49 页把「外墙A1-3」记成「A1=3」，
 * 编号匹配永远命中不了这一页，系统退到另一份同编号 A1-3 的图集页，
 * 客户看到的是「复合保温板外贴热固聚苯板」系统的表。
 */
describe("构造编号归一", () => {
  it("把等号当连字符，去掉部位前缀", () => {
    expect(normalizeConstructionCode("A1=3")).toBe("A1-3");
    expect(normalizeConstructionCode("外墙A1=3")).toBe("A1-3");
    expect(normalizeConstructionCode("外墙A1-3")).toBe("A1-3");
    expect(normalizeConstructionCode(" 屋面F4-1 ")).toBe("F4-1");
  });

  it("全角等号同样处理，空值不抛错", () => {
    expect(normalizeConstructionCode("A1＝3")).toBe("A1-3");
    expect(normalizeConstructionCode(null)).toBe("");
  });
});
