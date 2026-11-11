import "dotenv/config";
import { expect, it } from "vitest";
import { bindCalculationMode } from "./calculation-mode-review.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
const message = "按整体当量法计算板材24mm，不做达标判断";
const proposal = () => domainSemanticFixture(message, "THERMAL_CALCULATE", { relation: "NEW", calculationRequest: {
  mode: "LAYERED", schemeId: null, productSpecId: null, targetLayerId: null, thicknessMm: 24, evidence: message, thicknessEvidence: "24mm" } });
it("方法复核只修改方法，不能修改身份、数值、规则或提高原执行授权", () => {
  const p = proposal(), review = { mode: "EQUIVALENT", evidence: message, confidence: .96 };
  expect(bindCalculationMode(message, p, review)).toEqual({ ...p, calculationRequest: { ...p.calculationRequest, mode: "EQUIVALENT" } });
  const negated = { ...p, effectRequest: { direct: true, polarity: "NEGATED" as const, speechAct: "REQUEST" as const, evidence: message } };
  expect(applyDomainPolicy(message, bindCalculationMode(message, negated, review)!).mutation).toBe("NONE");
  for (const raw of [{ ...review, confidence: .89 }, { ...review, evidence: "整体当量法" }, { ...review, schemeId: "fake" }, { ...review, mode: null }])
    expect(bindCalculationMode(message, p, raw)).toBeUndefined();
  expect(bindCalculationMode(message, { ...p, relation: "CONTINUE" }, { ...review, mode: null })?.calculationRequest?.mode).toBeNull();
});
