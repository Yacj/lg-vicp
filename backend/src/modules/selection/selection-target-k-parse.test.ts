import { describe, expect, it } from "vitest";
import { parseExplicitTargetK } from "./selection-target-k-parse.js";

/**
 * 这些用例来自真实对话走查（2026-11-06）：
 * 用户说「外墙 K 不超过 0.30」时系统反问「0.30 是不是传热系数」，流程卡死在第三步。
 */
describe("parseExplicitTargetK", () => {
  it("识别行业标准写法：外墙 K 不超过", () => {
    expect(parseExplicitTargetK("外墙 K 不超过 0.30")).toEqual([
      { applicationPart: "EXTERNAL_WALL", targetK: 0.3, comparator: "LTE" }
    ]);
  });

  it("识别传热系数全称与小于号", () => {
    expect(parseExplicitTargetK("外墙传热系数小于0.25")).toEqual([
      { applicationPart: "EXTERNAL_WALL", targetK: 0.25, comparator: "LT" }
    ]);
  });

  it("屋面与外墙各取各的值", () => {
    const parsed = parseExplicitTargetK("外墙 K≤0.30，屋面 K≤0.20");
    expect(parsed).toHaveLength(2);
    expect(parsed.find(item => item.applicationPart === "EXTERNAL_WALL")?.targetK).toBe(0.3);
    expect(parsed.find(item => item.applicationPart === "ROOF")?.targetK).toBe(0.2);
  });

  it("「不超过」是 ≤，「低于」是严格小于", () => {
    expect(parseExplicitTargetK("外墙K不超过0.3")[0]?.comparator).toBe("LTE");
    expect(parseExplicitTargetK("外墙K低于0.3")[0]?.comparator).toBe("LT");
  });

  it("写法「K 值取 0.28」按不超过处理", () => {
    expect(parseExplicitTargetK("外墙 K 值取 0.28")[0]).toEqual({
      applicationPart: "EXTERNAL_WALL", targetK: 0.28, comparator: "LTE"
    });
  });

  it("只提一种部位时把值归给它", () => {
    expect(parseExplicitTargetK("K 不超过 0.24，做屋面")[0]?.applicationPart).toBe("ROOF");
  });

  it("部位不明时返回 null，由调用方按唯一部位补齐，不猜", () => {
    expect(parseExplicitTargetK("K 不超过 0.30")[0]?.applicationPart).toBeNull();
  });

  it("导热系数与热阻不算目标 K", () => {
    expect(parseExplicitTargetK("导热系数 0.033")).toEqual([]);
    expect(parseExplicitTargetK("热阻 R 不小于 2.5")).toEqual([]);
  });

  it("没有比较词就不当作目标值", () => {
    expect(parseExplicitTargetK("外墙 K 0.30")).toEqual([]);
  });

  it("数值越界不采纳", () => {
    expect(parseExplicitTargetK("外墙 K 不超过 30")).toEqual([]);
  });

  it("反序写法：0.30 以下", () => {
    expect(parseExplicitTargetK("外墙 K 做到 0.30 以下")[0]?.targetK).toBe(0.3);
  });
});
