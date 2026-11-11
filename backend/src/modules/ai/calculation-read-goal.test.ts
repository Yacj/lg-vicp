import "dotenv/config";
import { expect, it } from "vitest";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { bindCalculationReadGoal } from "./calculation-read-goal.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
import { renderCalculationRead } from "./conversation-calculation.service.js";

const message = "分层计算的话，芯材要给你什么条件？";
const proposal = () => domainSemanticFixture(message, "KNOWLEDGE_EXPLAIN", { factRead: {
  mode: "EXPLAIN", metric: null, evidence: message, historyClaim: false }, reference: { scope: "NONE", revision: null, items: [] } });
const raw = { purpose: "INPUT_REQUIREMENTS", method: "LAYERED", confidence: .95, evidence: message };
it("只读目标区分输入要求和旧记录来源，仍走原Policy，不提升原置信度或发起计算", () => {
  const p = proposal(), bound = bindCalculationReadGoal(message, p, raw);
  expect(bound.calculationRead).toMatchObject({ purpose: "INPUT_REQUIREMENTS", method: "LAYERED" });
  expect(bound.factRead).toBeNull(); expect(bound.confidence).toBe(p.confidence);
  expect(applyDomainPolicy(message, bound).mutation).toBe("NONE");
  expect(applyDomainPolicy(message, { ...bound, confidence: .7 }).intent).toBe("CLARIFY");
});
it.each(["effect", "query", "evidence", "confidence", "other"])("%s提案不能获得计算读取或其他操作权限", kind => {
  const p = proposal(), r = { ...raw };
  if (kind === "effect") p.requestedEffect = "CALCULATE";
  if (kind === "query") p.intent = "REFERENCE_QUERY";
  if (kind === "evidence") r.evidence = "不存在的原话";
  if (kind === "confidence") r.confidence = .8;
  if (kind === "other") r.purpose = "OTHER";
  expect(bindCalculationReadGoal(message, p, r)).toBe(p);
});
it("来源问题不重复计算表，分层缺参问题不冒充旧结果，也不产生新数值", () => {
  const candidate = { id: "record", inputSnapshot: { mode: "EQUIVALENT", thicknessMm: 25 } };
  const origin = renderCalculationRead(candidate, { purpose: "PROVENANCE" });
  expect(origin).toContain("实际计算"); expect(origin).toContain("25mm"); expect(origin).not.toContain("| 构造层");
  const requirements = renderCalculationRead(candidate, { purpose: "INPUT_REQUIREMENTS", method: "LAYERED" });
  expect(requirements).toContain("芯材厚度不能"); expect(requirements).toContain("没有记录或有冲突");
  expect(requirements).not.toContain("25mm"); expect(requirements).not.toContain("K=");
});
