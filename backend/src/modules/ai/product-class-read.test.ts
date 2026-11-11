import "dotenv/config";
import { expect, it } from "vitest";
import { bindProductClassRead, productClassReadIsComplete } from "./product-class-read.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
const message = "一型和二型甲保温板有哪些参数";
const original = () => domainSemanticFixture(message, "PRODUCT_DISCOVERY", { relation: "NEW", productQuery: {
  scope: "IDENTITY", entityText: "甲保温板", granularity: "PRODUCT", evidence: message }, reference: { scope: "NONE", revision: null, items: [] } });
const review = { goal: "PARAMETERS", classes: [{ value: "I", operation: "INCLUDE", evidence: "一型" },
  { value: "II", operation: "INCLUDE", evidence: "二型" }], confidence: .96, evidence: message };
it("多型号读取保留每个原话型号，只调整读取目标，不生成产品ID、参数或写入授权", () => {
  const p = original(), result = bindProductClassRead(message, p, review)!;
  expect(result.intent).toBe("PRODUCT_DETAIL"); expect(result.readGoal).toBe("PARAMETERS");
  expect(result.confidence).toBe(p.confidence); expect(result.productQuery?.entityText).toBe("甲保温板");
  expect(result.productQuery?.classFilters).toHaveLength(2);
  expect(productClassReadIsComplete(message, result)).toBe(true);
  expect(productClassReadIsComplete(message, { ...result, productQuery: { ...result.productQuery!, classFilters: result.productQuery!.classFilters!.slice(0, 1) } })).toBe(false);
  expect(applyDomainPolicy(message, result).intent).toBe("PRODUCT_DETAIL");
  for (const raw of [{ ...review, classes: review.classes.slice(0, 1) }, { ...review, confidence: .89 },
    { ...review, classes: [{ ...review.classes[0], value: "III" }, review.classes[1]] }, { ...review, productId: "fake" }])
    expect(bindProductClassRead(message, p, raw)).toBeUndefined();
  expect(applyDomainPolicy("介绍甲保温板", { ...result, productQuery: { ...result.productQuery!, evidence: "介绍甲保温板" } }).intent).toBe("CLARIFY");
  expect(bindProductClassRead(message + "，小于0.006", p, { ...review, evidence: message + "，小于0.006" })).toBeUndefined();
});
it("排除型号仍保持排除，不能通过读取复核授予操作", () => {
  const text = "不看一型，只看二型甲保温板的参数", p = original(); p.evidence = text; p.productQuery!.evidence = text;
  const result = bindProductClassRead(text, p, { ...review, evidence: text, classes: [
    { value: "I", operation: "EXCLUDE", evidence: "不看一型" }, { value: "II", operation: "INCLUDE", evidence: "只看二型" }] })!;
  expect(result.productQuery?.classFilters?.[0]?.operation).toBe("EXCLUDE");
  expect(bindProductClassRead(text, { ...p, requestedEffect: "STATE_MUTATION" }, { ...review, evidence: text })).toBeUndefined();
});
