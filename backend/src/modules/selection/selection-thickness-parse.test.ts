import { describe, expect, it } from "vitest";
import { clearsThicknessBound, describeThicknessBound, meetsThicknessBound, parseThicknessBound } from "./selection-thickness-parse.js";

describe("保温层厚度约束解析", () => {
  /** 客户 2026-11-26 的原话，连说了三遍都没被识别 */
  it("识别客户原话「保温层厚度大于80mm」", () => {
    expect(parseThicknessBound("复合外模板保温系统，保温层厚度大于80mm")).toEqual({
      minMm: 80,
      minExclusive: true,
      maxMm: null,
      maxExclusive: false
    });
  });

  it("「保温厚度要大于80mm」这种省略「层」的说法也认", () => {
    expect(parseThicknessBound("保温厚度要大于80mm")?.minMm).toBe(80);
    expect(parseThicknessBound("保温层厚度要大于80mm")?.minMm).toBe(80);
  });

  it("不小于 / 至少 是非严格下限，大于 是严格下限", () => {
    expect(parseThicknessBound("保温板厚度不小于40mm")).toEqual({
      minMm: 40,
      minExclusive: false,
      maxMm: null,
      maxExclusive: false
    });
    expect(parseThicknessBound("保温层至少 60mm")?.minExclusive).toBe(false);
    expect(parseThicknessBound("保温层厚度>80mm")?.minExclusive).toBe(true);
  });

  it("同时给上下限时都收", () => {
    const bound = parseThicknessBound("保温层厚度不低于50mm，且不大于100mm");
    expect(bound?.minMm).toBe(50);
    expect(bound?.maxMm).toBe(100);
  });

  /** 指定档位不是约束：缺少比较词就不能当成下限，否则会把「选 20mm」读成「≥20mm」 */
  it("「保温层 20mm」这种指定档位不算约束", () => {
    expect(parseThicknessBound("外墙D1-1，保温层 20mm，K=0.159")).toBeNull();
  });

  it("墙体厚度、洞口尺寸不能当成保温层厚度", () => {
    expect(parseThicknessBound("墙体厚度大于200mm")).toBeNull();
    expect(parseThicknessBound("窗洞口宽度大于1200mm")).toBeNull();
  });

  it("脱离合理区间的数值不采纳", () => {
    expect(parseThicknessBound("保温层厚度大于2000mm")).toBeNull();
    expect(parseThicknessBound("保温层厚度大于1mm")).toBeNull();
  });

  it("约束判定：严格与非严格的边界", () => {
    const strict = parseThicknessBound("保温层厚度大于80mm");
    expect(meetsThicknessBound(80, strict)).toBe(false);
    expect(meetsThicknessBound(85, strict)).toBe(true);
    const inclusive = parseThicknessBound("保温层厚度不小于80mm");
    expect(meetsThicknessBound(80, inclusive)).toBe(true);
    expect(meetsThicknessBound(75, inclusive)).toBe(false);
  });

  it("回显文案可直接进回答", () => {
    expect(describeThicknessBound(parseThicknessBound("保温层厚度大于80mm"))).toBe("厚度 > 80mm");
  });

  /**
   * 客户常直接说「厚度大于80mm」，主语省略了「保温层」。
   * 以前只认「保温层/保温板」这类主体，这种简写整句抽不到，等于厚度约束没提。
   */
  it("省略主体的「厚度大于80mm」也要认", () => {
    expect(parseThicknessBound("厚度大于80mm")).toMatchObject({ minMm: 80, minExclusive: true });
    expect(parseThicknessBound("厚度小于60mm")).toMatchObject({ maxMm: 60, maxExclusive: true });
  });

  /** 墙厚不是保温层厚，别把「墙体厚度大于200mm」当成厚度约束 */
  it("墙体厚度不算保温层厚度", () => {
    expect(parseThicknessBound("墙体厚度大于200mm")).toBeNull();
  });

  /**
   * 区间写法。2026-11-29 实测：「保温层厚度 60 到 90 之间」没被解析，
   * 系统照样推荐了 55mm，客户的下限被完全忽略。
   */
  it("区间写法三种都要认", () => {
    expect(parseThicknessBound("保温层厚度 60 到 90 之间")).toMatchObject({ minMm: 60, maxMm: 90 });
    expect(parseThicknessBound("保温层厚度 60~90")).toMatchObject({ minMm: 60, maxMm: 90 });
    expect(parseThicknessBound("保温厚度在60和90之间")).toMatchObject({ minMm: 60, maxMm: 90 });
  });

  it("后置写法的「80 以上」「60 以下」", () => {
    expect(parseThicknessBound("厚度 80 以上")).toMatchObject({ minMm: 80, minExclusive: false });
    expect(parseThicknessBound("保温层 60mm 以下")).toMatchObject({ maxMm: 60, maxExclusive: false });
  });

  it("区间约束会同时卡住上下限", () => {
    const bound = parseThicknessBound("保温层厚度 60 到 90 之间");
    expect(meetsThicknessBound(55, bound)).toBe(false);
    expect(meetsThicknessBound(60, bound)).toBe(true);
    expect(meetsThicknessBound(90, bound)).toBe(true);
    expect(meetsThicknessBound(95, bound)).toBe(false);
  });
});

describe("撤销厚度要求", () => {
  it("客户主动说不要厚度条件时才认", () => {
    expect(clearsThicknessBound("厚度不用管了")).toBe(true);
    expect(clearsThicknessBound("保温层厚度不限")).toBe(true);
    expect(clearsThicknessBound("不限厚度")).toBe(true);
    expect(clearsThicknessBound("把厚度要求去掉")).toBe(true);
    expect(clearsThicknessBound("取消厚度要求")).toBe(true);
    expect(clearsThicknessBound("厚度没要求")).toBe(true);
  });

  it("没提厚度不等于撤销，比较句里也不能误判", () => {
    // 这一句根本没提厚度：保留客户之前说的条件
    expect(clearsThicknessBound("K 改成 0.25")).toBe(false);
    // 「不小于」不是「不限」，不能被当成撤销
    expect(clearsThicknessBound("保温层厚度不小于40mm")).toBe(false);
    expect(clearsThicknessBound("保温层厚度大于40mm")).toBe(false);
    expect(clearsThicknessBound("保温层厚度不能小于40mm")).toBe(false);
  });
});
