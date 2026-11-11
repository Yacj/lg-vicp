import "dotenv/config";
import { expect, it } from "vitest";
import { bindProductIntroduction } from "./product-introduction-review.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
const message = "想认识一下甲型复合板（芯材乙）";
const proposal = () => domainSemanticFixture(message, "KNOWLEDGE_EXPLAIN", { relation: "NEW", readGoal: "PRODUCTS",
  reference: { scope: "NONE", revision: null, items: [] },
  factRead: { mode: "EXPLAIN", metric: null, historyClaim: false, evidence: message } });
const raw = { goal: "INTRODUCTION", name: "甲型复合板（芯材乙）", confidence: .96, evidence: message };
it("误归需求建议的泛称介绍经复核后读取真实产品，仍通过原Policy且不授予方案操作", () => {
  const question = "客户来了解咱们的板，帮我准备一段介绍";
  const p = domainSemanticFixture(question, "SOLUTION_ADVICE", { readGoal: "PRODUCTS", adviceMode: "GENERAL_REFERENCE",
    confidence: .86, reference: { scope: "NONE", revision: null, items: [] } });
  const review = { goal: "INTRODUCTION", scope: "CATALOG", name: null, confidence: .96, evidence: question };
  const bound = bindProductIntroduction(question, p, review)!;
  expect(bound.productQuery).toMatchObject({ scope: "CATALOG", entityText: null, readStyle: "OVERVIEW" });
  expect(bound.confidence).toBe(.86); expect(bound.effectRequest).toBeNull();
  expect(applyDomainPolicy(question, bound)).toMatchObject({ intent: "PRODUCT_DISCOVERY", mutation: "NONE" });
  expect(bindProductIntroduction(question, p, { ...review, goal: "UNCHANGED" })).toBeUndefined();
  expect(bindProductIntroduction(question, p, { ...review, name: "虚构板" })).toBeUndefined();
  expect(bindProductIntroduction(question, p, { ...review, evidence: "介绍" })).toBeUndefined();
  expect(bindProductIntroduction(question, { ...p, confidence: .6 }, review)).toBeUndefined();
});
it("介绍给客户的输出目标独立于原受众分类，仍只读取原话指定的产品", () => {
  const question = "帮我准备甲板给客户看的介绍", p = domainSemanticFixture(question, "SOLUTION_ADVICE", {
    readGoal: "PRODUCTS", adviceMode: "GENERAL_REFERENCE", audience: "UNSPECIFIED",
    reference: { scope: "NONE", revision: null, items: [] } });
  const bound = bindProductIntroduction(question, p, { goal: "CUSTOMER_INTRODUCTION", scope: "IDENTITY", name: "甲板",
    confidence: .96, evidence: question })!;
  expect(bound.audience).toBe("SALES"); expect(bound.productQuery?.entityText).toBe("甲板");
  expect(bound.confidence).toBe(p.confidence); expect(bound.requestedEffect).toBe("READ_ONLY");
  expect(bound).not.toHaveProperty("candidateId"); expect(bound).not.toHaveProperty("catalogProductId");
  expect(applyDomainPolicy(question, bound).mutation).toBe("NONE");
});
it.each(["价格", "数字", "参考", "参数", "操作", "歧义", "续问"])("介绍复核不接管%s合同", kind => {
  const question = "帮我讲讲现有板材", p = domainSemanticFixture(question, "SOLUTION_ADVICE", {
    readGoal: "PRODUCTS", adviceMode: "GENERAL_REFERENCE", reference: { scope: "NONE", revision: null, items: [] } });
  const review = { goal: "INTRODUCTION", scope: "CATALOG", name: null, confidence: .96, evidence: question };
  let text = question;
  if (kind === "价格") review.goal = "UNCHANGED";
  if (kind === "数字") text += "，每平米100元";
  if (kind === "参考") p.reference.scope = "CURRENT_SELECTED";
  if (kind === "参数") p.readGoal = "PARAMETERS";
  if (kind === "操作") p.requestedEffect = "STATE_MUTATION";
  if (kind === "歧义") p.ambiguity = ["产品名称不确定"];
  if (kind === "续问") p.productContinuation = { action: "PARAMETERS", field: null, match: "READ", evidence: question };
  expect(bindProductIntroduction(text, p, review)).toBeUndefined();
});
it("产品读取目标不能被构造解释合同掩盖；名称只保留原话，来源另行核验", () => {
  const p = proposal();
  expect(bindProductIntroduction(message, p, raw)).toMatchObject({ intent: "PRODUCT_DISCOVERY", factRead: null,
    confidence: p.confidence, requestedEffect: "READ_ONLY", productQuery: { entityText: raw.name } });
  expect(p.factRead?.mode).toBe("EXPLAIN");
  expect(bindProductIntroduction(message, { ...p, readGoal: undefined }, raw)?.intent).toBe("PRODUCT_DISCOVERY");
});
it.each(["effect", "value", "code", "history", "goal", "reference", "comparison", "evidence", "name", "confidence"])("%s不能被只读目标复核删除或编造", kind => {
  const p = proposal(), review = { ...raw }; let text = message;
  if (kind === "effect") p.requestedEffect = "STATE_MUTATION";
  if (kind === "value") text += "，热阻5";
  if (kind === "code") text += "，核对外墙A1-1";
  if (kind === "history") p.factRead!.historyClaim = true;
  if (kind === "goal") p.readGoal = "SCHEMES";
  if (kind === "reference") p.reference.scope = "CURRENT_SELECTED";
  if (kind === "comparison") p.factRead!.mode = "COMPARE";
  if (kind === "evidence") review.evidence = "不存在的证据";
  if (kind === "name") review.name = "正式甲板";
  if (kind === "confidence") review.confidence = .89;
  expect(bindProductIntroduction(text, p, review)).toBeUndefined();
});
