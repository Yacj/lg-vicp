import "dotenv/config";
import { describe, expect, it } from "vitest";
import { productLayerOf } from "./product-compare.service.js";

/**
 * 对比表里 λ 与 α 必须取「保温层」那一层。
 * 图集页的层里，保温层厚度是空的（由客户在对话/计算器里填），
 * 拿错层会让整列 λ 变成砂浆的 0.93，客户一眼就看出来不对。
 */
describe("取图集页的保温层参数", () => {
  it("优先取厚度为空的那层（保温层）", () => {
    const layers = [
      { name: "混合砂浆", thicknessMm: 20, lambda: 0.87, alpha: 1 },
      { name: "VICP复合保温板", thicknessMm: null, lambda: 0.005, alpha: 1.25 },
      { name: "抹面胶浆", thicknessMm: 5, lambda: 0.93, alpha: 1 }
    ];
    expect(productLayerOf(layers)).toEqual({ lambda: 0.005, alpha: 1.25 });
  });

  it("没有空厚度层时取导热系数最小的一层", () => {
    const layers = [
      { name: "钢筋混凝土", thicknessMm: 200, lambda: 1.74, alpha: 1 },
      { name: "石墨聚苯板", thicknessMm: 40, lambda: 0.032, alpha: 1.15 }
    ];
    expect(productLayerOf(layers)).toEqual({ lambda: 0.032, alpha: 1.15 });
  });

  it("缺导热系数的层不参与挑选，整页没有可用层时返回空", () => {
    expect(productLayerOf([{ name: "基层", thicknessMm: 200, lambda: null }])).toEqual({ lambda: null, alpha: null });
    expect(productLayerOf([])).toEqual({ lambda: null, alpha: null });
  });
});
