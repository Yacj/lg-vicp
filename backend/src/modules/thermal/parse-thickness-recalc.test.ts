import { describe, expect, it } from "vitest";
import { parseThicknessRecalcIntent } from "./parse-thickness-recalc.js";

describe("识别「改厚度算 K」的请求", () => {
  it("点名材料时按芯材处理", () => {
    expect(parseThicknessRecalcIntent("D4-1 构造，真空绝热板 55mm，K 是多少")).toMatchObject({
      code: "外墙D4-1", newThicknessMm: 55, layerHint: "真空绝热板", asPlateTotal: false
    });
    expect(parseThicknessRecalcIntent("把外墙D4-1 的岩棉改到 50mm，算下 K")).toMatchObject({
      code: "外墙D4-1", newThicknessMm: 50, asPlateTotal: false
    });
  });

  /** 只说「保温层 50mm」时，50 是成品板厚，要扣固定层才能得到芯材 */
  it("说保温层/板厚时按成品厚度处理", () => {
    expect(parseThicknessRecalcIntent("外墙D4-1 保温层厚度改成 78mm，算 K")).toMatchObject({
      newThicknessMm: 78, asPlateTotal: true
    });
    expect(parseThicknessRecalcIntent("外墙E1-1 保温板做到 100mm，K 多少")).toMatchObject({
      code: "外墙E1-1", newThicknessMm: 100, asPlateTotal: true
    });
  });

  it("屋面构造编号也认", () => {
    expect(parseThicknessRecalcIntent("屋面Ⅰ-P1 真空绝热板改成 20mm，算 K")).toMatchObject({
      code: "屋面Ⅰ-P1", newThicknessMm: 20
    });
  });

  /** 没有构造编号时不能猜，否则会把普通选型请求带进计算 */
  it("没有构造编号不认", () => {
    expect(parseThicknessRecalcIntent("复合外模板保温层厚度要大于80mm")).toBeNull();
  });

  /** 有编号有厚度但没有「算/K」诉求，是单纯查档位，不能抢走原有查询 */
  it("纯查询不算改厚度", () => {
    expect(parseThicknessRecalcIntent("外墙D1-1 保温层 25mm 那一档")).toBeNull();
  });

  /** 单位必须带，否则「K 0.30」这种会被误当厚度 */
  it("没有 mm 单位的不算厚度", () => {
    expect(parseThicknessRecalcIntent("外墙D4-1 改成 0.30，算什么")).toBeNull();
  });

  /**
   * 不要求改动动词：客户直接说「D4-1，真空绝热板 55mm，K 是多少」也是在试新厚度。
   * 是否为图集已有档位由调用方先查表决定，查到就用表里的值，查不到才走重算。
   */
  it("给编号+厚度+诉求词就算改厚度意图（不强制改动动词）", () => {
    expect(parseThicknessRecalcIntent("D4-1 构造，真空绝热板 55mm，K 是多少")).not.toBeNull();
    expect(parseThicknessRecalcIntent("外墙D4-1 是 50mm 吗，K 是多少")).not.toBeNull();
  });
});
