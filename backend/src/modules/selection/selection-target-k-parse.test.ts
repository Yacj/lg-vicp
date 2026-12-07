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

  /**
   * 运算符是刻意做成可选的：客户最常说「外墙 K 0.30」，中间没有任何比较词。
   * 早先要求必须有「为/：/≤」，这种说法一个都抽不到，一句话给齐条件时 K 会整个丢掉。
   */
  it("没有比较词的口语写法「外墙 K 0.30」也要认", () => {
    expect(parseExplicitTargetK("外墙 K 0.30")[0]).toMatchObject({
      applicationPart: "EXTERNAL_WALL",
      targetK: 0.3,
      comparator: "LTE"
    });
  });

  /**
   * 改条件时的口语：「K 放宽到 0.45」「K 降到 0.25」。
   * 2026-11-27 覆盖测试 J 组复现：客户说了「K 放宽到 0.45」，
   * 回答里的条件却还停在 0.32，因为「放宽到」夹在 K 和数值之间导致整句抽不到。
   */
  it("改条件的口语动词也能抽出目标值", () => {
    expect(parseExplicitTargetK("K 放宽到 0.45")[0]?.targetK).toBe(0.45);
    expect(parseExplicitTargetK("K 降到 0.25")[0]?.targetK).toBe(0.25);
    expect(parseExplicitTargetK("K改到0.3")[0]?.targetK).toBe(0.3);
    expect(parseExplicitTargetK("K 提高到 0.40")[0]?.targetK).toBe(0.4);
    // 「调到」是最常用的一种，2026-11-29 覆盖测试 N2 组就是被它卡住的
    expect(parseExplicitTargetK("K 调到 0.28")[0]?.targetK).toBe(0.28);
    expect(parseExplicitTargetK("K调到0.28")[0]?.targetK).toBe(0.28);
    expect(parseExplicitTargetK("K 调成 0.25")[0]?.targetK).toBe(0.25);
  });

  it("数值越界不采纳", () => {
    expect(parseExplicitTargetK("外墙 K 不超过 30")).toEqual([]);
  });

  it("反序写法：0.30 以下", () => {
    expect(parseExplicitTargetK("外墙 K 做到 0.30 以下")[0]?.targetK).toBe(0.3);
  });
});
