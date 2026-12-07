import { describe, expect, it } from "vitest";
import { isProductRecommendationRequest, productRecommendationAsk, shouldAppendRecommendationAsk } from "./product-recommendation-ask.js";

/**
 * 「给我推荐个产品」= 请帮我做决定，不是「你们都有啥」。
 * 没有部位和指标时，推荐只能是猜的，所以要补一句条件引导；
 * 但如果客户已经说了外墙/屋面或 K，就不该再问一遍。
 */
describe("推荐产品的条件引导", () => {
  it("认出推荐类说法", () => {
    for (const message of ["给我推荐个产品", "推荐一下", "选一个吧", "哪款合适", "用什么好", "帮我选"]) {
      expect(isProductRecommendationRequest(message), message).toBe(true);
    }
  });

  it("介绍类说法不算推荐，不该追问", () => {
    for (const message of ["你们有哪些产品", "介绍一下 VICP 复合保温板", "这个产品有什么参数"]) {
      expect(isProductRecommendationRequest(message), message).toBe(false);
    }
  });

  it("没给部位和指标时给出两项最少条件", () => {
    const ask = productRecommendationAsk("给我推荐个产品");
    expect(ask).toContain("哪个部位（外墙还是屋面）");
    expect(ask).toContain("传热系数 K");
  });

  it("已经说了部位或目标 K 就不再问", () => {
    expect(productRecommendationAsk("给我推荐个外墙的产品")).toBeNull();
    expect(productRecommendationAsk("屋面这块推荐个产品")).toBeNull();
    expect(productRecommendationAsk("推荐个能做到 0.30 的产品")).toBeNull();
    expect(productRecommendationAsk("推荐个 K≤0.3 的产品")).toBeNull();
  });

  it("模型已经问过部位或 K 时不再追加，避免一轮问两遍", () => {
    expect(shouldAppendRecommendationAsk("现有产品有两款，参数可以继续查。", "给我推荐个产品")).toBe(true);
    expect(shouldAppendRecommendationAsk("现有产品有两款。你的项目是外墙还是屋面？", "给我推荐个产品")).toBe(false);
    expect(shouldAppendRecommendationAsk("现有产品有两款。希望达到多少传热系数？", "给我推荐个产品")).toBe(false);
  });

  it("非推荐类提问永远不追加", () => {
    expect(shouldAppendRecommendationAsk("你们有哪些产品？", "你们有哪些产品")).toBe(false);
  });
});
