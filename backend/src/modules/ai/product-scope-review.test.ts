import "dotenv/config";
import { expect, it } from "vitest";
import { bindProductScope, bindProductNameRead, productScopeNameFragment, normalizeInitialProductRead } from "./product-scope-review.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
const question = "刚开始做销售，先让我了解咱们卖的板材吧";
const proposal = () => domainSemanticFixture(question, "PRODUCT_DISCOVERY", { productQuery: {
  scope: "IDENTITY", entityText: "咱们卖的板材", granularity: "PRODUCT", evidence: question },
  reference: { scope: "NONE", revision: null, items: [] } });
const review = { scope: "GENERAL_CATALOG", confidence: .96, evidence: question, namedSubject: null };
it("首次明确产品多参数读取去掉冗余续问壳，身份、读取目标、置信及证据仍由原Policy核验", async () => {
  const { applyDomainPolicy } = await import("./ai-domain-policy.js");
  const message = "看看甲保温板的厚度和导热参数";
  const p = domainSemanticFixture(message, "PRODUCT_DETAIL", { relation: "NEW", readGoal: "PARAMETERS",
    productQuery: { scope: "IDENTITY", entityText: "甲保温板", granularity: "PRODUCT", evidence: message },
    productContinuation: { action: "PARAMETERS", field: null, match: "READ", evidence: message },
    reference: { scope: "NONE", revision: null, items: [] } });
  const bound = normalizeInitialProductRead(p);
  expect(bound).toEqual({ ...p, productContinuation: null });
  expect(applyDomainPolicy(message, bound).intent).toBe("PRODUCT_DETAIL");
  expect(applyDomainPolicy(message, bound, null, { productQuery: { ...p.productQuery!, entityText: "旧产品" } }).intent).toBe("PRODUCT_DETAIL");
  expect(normalizeInitialProductRead({ ...p, relation: "CONTINUE" }).productContinuation).not.toBeNull();
  expect(normalizeInitialProductRead({ ...p, productContinuation: { ...p.productContinuation!, field: "LAMBDA" } }).productContinuation).not.toBeNull();
  expect(normalizeInitialProductRead({ ...p, requestedEffect: "STATE_MUTATION" }).productContinuation).not.toBeNull();
  expect(applyDomainPolicy(message, { ...bound, productQuery: { ...bound.productQuery!, entityText: "乙保温板" } }).intent).toBe("CLARIFY");
});
it("泛称复核只改变只读产品范围，不提高主语义置信度或授权操作", () => {
  const original = proposal(), bound = bindProductScope(question, original, review);
  expect(bound.productQuery?.scope).toBe("CATALOG");
  expect(bound.productQuery?.entityText).toBeNull();
  expect(bound.confidence).toBe(original.confidence);
  expect(bound.requestedEffect).toBe("READ_ONLY");
});
it("泛称参数阅读仍返回技术数据，范围归一不丢已验证的阅读风格或类别条件", () => {
  const message = "把我们现有板的厚度和保温参数列给我看看";
  const p = domainSemanticFixture(message, "PRODUCT_DISCOVERY", { readGoal: "PRODUCTS", productQuery: {
    scope: "CATALOG", entityText: null, granularity: "CATALOG", evidence: message }, reference: { scope: "NONE", revision: null, items: [] } });
  const bound = bindProductScope(message, p, { ...review, evidence: message, readStyle: "PARAMETERS" });
  expect(bound.productQuery?.readStyle).toBe("PARAMETERS");
  expect(bound.confidence).toBe(p.confidence); expect(bound.readGoal).toBe("PRODUCTS");
  const named = { ...proposal(), productQuery: { ...proposal().productQuery!, readStyle: "PARAMETERS" as const } };
  expect(bindProductScope(question, named, { ...review, readStyle: "OVERVIEW" }).productQuery?.readStyle).toBe("PARAMETERS");
  expect(bindProductScope(message, p, { ...review, evidence: "伪造问题", readStyle: "PARAMETERS" })).toBe(p);
});
it.each(["name", "number", "effect", "scope", "evidence", "confidence"])("%s不能借泛称复核丢失条件", kind => {
  const p = proposal(), r = { ...review }; let message = question;
  if (kind === "name") r.namedSubject = "某个名称" as never;
  if (kind === "number") message += "，厚度30mm";
  if (kind === "effect") p.requestedEffect = "STATE_MUTATION";
  if (kind === "scope") p.reference.scope = "CURRENT_SELECTED";
  if (kind === "evidence") r.evidence = "不存在的证据";
  if (kind === "confidence") r.confidence = .89;
  expect(bindProductScope(message, p, r)).toBe(p);
});
it("本轮重述建议名称并明确只读查看，可独立复核；否定、无证据或新数值不能借此放行", () => {
  const message = "名字应该是甲板吧，先按甲板看看资料";
  const p = proposal();p.productQuery = { scope: "IDENTITY", entityText: "甲板", granularity: "PRODUCT", evidence: message };
  const raw = { readRequested: true, confidence: .96, evidence: message };
  expect(bindProductNameRead(message, p, "甲板", raw).queryContext).toBe("CURRENT_TURN");
  expect(bindProductNameRead(message, p, "甲板", { ...raw, readRequested: false })).toBe(p);
  expect(bindProductNameRead(message, p, "甲板", { ...raw, evidence: "甲板" })).toBe(p);
  expect(bindProductNameRead(message + "，小于0.35", p, "甲板", { ...raw, evidence: message + "，小于0.35" })).toBe(p);
});
it("从冗长名称片段中取得原话专名只供提示，不修改原查询或猜正式名称", () => {
  const message = "想看甲保闻板那种做法", p = proposal();
  p.productQuery = { scope: "IDENTITY", entityText: "甲保闻板那种做法", granularity: "PRODUCT", evidence: message };
  const raw = { scope: "KEEP", confidence: .95, namedSubject: "甲保闻板", evidence: message };
  expect(productScopeNameFragment(message, p, raw)).toBe("甲保闻板");
  expect(bindProductScope(message, p, raw)).toBe(p);
  expect(productScopeNameFragment(message, p, { ...raw, namedSubject: "甲保温板" })).toBeUndefined();
});
it("泛称提案复核出实际专名时只能按原话收窄，未知名称不能留在全目录中读取", () => {
  const message = "甲保闻板有哪些厚度", p = proposal();
  p.productQuery = { scope: "CATALOG", entityText: null, granularity: "CATALOG", evidence: message };
  const raw = { scope: "KEEP", confidence: .96, namedSubject: "甲保闻板", evidence: message, readStyle: "PARAMETERS" };
  const narrowed = bindProductScope(message, p, raw);
  expect(narrowed.productQuery).toMatchObject({ scope: "IDENTITY", entityText: "甲保闻板", readStyle: "PARAMETERS" });
  expect(narrowed.confidence).toBe(p.confidence); expect(narrowed.requestedEffect).toBe("READ_ONLY");
  expect(productScopeNameFragment(message, p, raw)).toBe("甲保闻板");
  expect(bindProductScope(message, p, { ...raw, namedSubject: "甲保温板" }).productQuery?.entityText).toBeNull();
});
