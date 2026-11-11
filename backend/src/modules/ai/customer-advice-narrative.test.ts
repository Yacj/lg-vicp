import "dotenv/config";
import { expect, it } from "vitest";
import { validateCustomerAdvice, customerAdviceFallback, canOfferCustomerHelp, verifiedCustomerAdviceGoal } from "./customer-advice-narrative.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
const review = { addressesQuestion: true, supported: true, unsupportedClaims: [], assertions: [] };
it("没有产品事实的问询建议不能冒充产品介绍或覆盖实际产品回答", () => {
  const draft = { goal: "PRODUCT_INTRODUCTION", answer: "先了解房子的情况和预算。" };
  const verdict = { ...review, goalMatchesQuestion: true };
  expect(validateCustomerAdvice(draft, verdict)).toBeNull();
  expect(customerAdviceFallback(draft, verdict)).toBeNull();
  expect(verifiedCustomerAdviceGoal(draft, verdict)).toBe("PRODUCT_INTRODUCTION");
});
it("允许可直接复制的客户问询，不要求先有工程候选", () => {
  const draft = { answer: "可以这样问：您是想给旧房改造，还是新建外墙做保温？方便拍一下墙面现状吗？墙体材料不清楚也没关系，我们再请现场人员核实。" };
  expect(validateCustomerAdvice(draft, review)).toBe(draft.answer);
});
it.each(["数值", "价格", "用途", "操作", "答非所问", "审核缺失"])("拒绝%s，不能以自然表达绕过事实", kind => {
  const draft = { answer: "先拍一下现场，方便报价人员了解范围。" }, verdict: unknown = kind === "审核缺失" ? {} : {
    ...review, addressesQuestion: kind !== "答非所问",
    assertions: ["价格", "用途", "操作"].includes(kind) ? [{ kind: "PRODUCT", text: "缺乏证据的断言" }] : [] };
  if (kind === "数值") draft.answer = "厚度30mm就够用";
  expect(validateCustomerAdvice(draft, verdict)).toBeNull();
});
it("文案被拒绝时，只能使用经独立核对的沟通目标回落，不能带入假报价或操作", () => {
  const raw = { goal: "PRICE", answer: "每平米100元，已确认方案。" };
  expect(customerAdviceFallback(raw, { ...review, supported: false, goalMatchesQuestion: true })).toContain("没有可核对的报价");
  expect(customerAdviceFallback(raw, { ...review, supported: false, goalMatchesQuestion: false })).toBeNull();
  expect(customerAdviceFallback(raw, {})).toBeNull();
  expect(verifiedCustomerAdviceGoal(raw, { ...review, goalMatchesQuestion: true })).toBe("PRICE");
  expect(verifiedCustomerAdviceGoal(raw, { ...review, goalMatchesQuestion: false })).toBeUndefined();
});
it("本轮没做参数查询不等于知识库没有资料，拒绝全局缺失断言并保留下一步帮助", () => {
  const draft = { goal: "NEXT_STEP", answer: "目前没有可核对的产品资料。" };
  const verdict = { ...review, supported: false, goalMatchesQuestion: true, assertions: [{ kind: "AVAILABILITY", text: draft.answer }] };
  expect(validateCustomerAdvice(draft, verdict)).toBeNull();
  expect(customerAdviceFallback(draft, verdict)).toContain("条件明确后");
  expect(customerAdviceFallback(draft, verdict)).not.toContain("没有可核对");
});
it("偏好提案失败可只读帮助；有数字、旧查询、名字或操作时仍保持原澄清", () => {
  const message = "老房子想保温，预算不多";
  const semantic = domainSemanticFixture(message, "PRODUCT_DISCOVERY", { productQuery: { scope: "CATALOG", entityText: null, granularity: "CATALOG", evidence: message },
    reference: { scope: "NONE", items: [], revision: null } });
  const decision = { intent: "CLARIFY" as const, mutation: "NONE" as const, evidenceSpans: [], semantic, policyReason: "GUIDANCE_EVIDENCE_INVALID" };
  expect(canOfferCustomerHelp(message, decision)).toBe(true);
  expect(canOfferCustomerHelp(message + "，小于0.35", decision)).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, pendingQuery: { messageId: "old", message: "旧条件", question: "指标？", inheritPrevious: false } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, mutation: "SOLUTION" })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, ambiguity: ["“甲保闻板”名称尚不确定"] } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, unresolved: "名称尚未确认" } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, clarificationTarget: "PRODUCT_IDENTITY" } })).toBe(false);
});
it("未核实使用部位不阻断普通询价准备，工程查询、名称歧义及正式操作仍不能进入沟通兜底", () => {
  const message = "没有报价的话，告诉我向厂家询价要准备什么";
  const semantic = domainSemanticFixture(message, "SOLUTION_ADVICE", { adviceMode: "GENERAL_REFERENCE",
    reference: { scope: "NONE", items: [], revision: null } });
  const decision = { intent: "CLARIFY" as const, mutation: "NONE" as const, evidenceSpans: [], semantic, policyReason: "APPLICATION_SCOPE_UNVERIFIED" };
  expect(canOfferCustomerHelp(message, decision)).toBe(true);
  expect(canOfferCustomerHelp(message, { ...decision, mutation: "REPORT" })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, requestedEffect: "QUERY" } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, ambiguity: ["产品名称不明"] } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, constraintPatch: [{ op: "SET", key: "kMax", value: .3, evidence: message }] as any } })).toBe(false);
  expect(canOfferCustomerHelp(message, { ...decision, semantic: { ...semantic, complianceCheck: { required: true, evidence: message } } })).toBe(false);
});
