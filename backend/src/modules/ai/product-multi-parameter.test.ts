import "dotenv/config";
import { expect, it } from "vitest";
import { validateProductParameterEvidence, matchesSpecThickness, type ProductParameterQuery } from "./product-parameter-query.js";
import { mergeParameterContinuation } from "./parameter-continuation.js";
import { evaluateLambdaFacts, renderLambdaAnswer, type LambdaFact } from "./product-parameter-read.service.js";

const previous: ProductParameterQuery = { parameter: "LAMBDA", subjectType: "PRODUCT_EQUIVALENT", subjectText: null, systemText: null,
  operator: "LT", targetValue: .006, tolerance: null, unit: "W/(m·K)", evidence: "保温产品导热系数小于0.006" };
const message = "板厚不超过30毫米，其他条件保持";
const filter = { operator: "LTE" as const, valueMm: 30, evidence: "板厚不超过30毫米" };
it("追加规格板厚不会以厚度比较词覆盖λ比较符，也不依赖模型复制旧目标值", () => {
  const proposal = { ...previous, operator: "READ" as const, targetValue: null, evidence: message, specThickness: filter };
  const bound = mergeParameterContinuation(message, proposal, previous);
  expect(bound.error).toBeUndefined();
  expect(bound.query).toMatchObject({ operator: "LT", targetValue: .006, subjectType: "PRODUCT_EQUIVALENT", specThickness: filter });
  const changed = mergeParameterContinuation("导热系数改成0.004", { ...bound.query!, targetValue: .004, evidence: "导热系数改成0.004" }, bound.query!);
  expect(changed.query).toMatchObject({ operator: "LT", targetValue: .004, specThickness: filter });
  expect(mergeParameterContinuation(message, { ...proposal, specThickness: null }, previous).error).toBeTruthy();
  expect(mergeParameterContinuation(message, { ...proposal, specThickness: { ...filter, operator: "LT" } }, previous).error).toBeTruthy();
});
it("首次双参数查询分别核验原话证据与严格边界，不能丢板厚或把λ数字冒充板厚", () => {
  const text = "保温产品导热系数小于0.006，板厚不超过30毫米";
  expect(validateProductParameterEvidence(text, { ...previous, evidence: text, specThickness: filter })).toBeNull();
  expect(validateProductParameterEvidence(text, { ...previous, evidence: text })).toBeTruthy();
  expect(validateProductParameterEvidence(text, { ...previous, evidence: text, specThickness: { ...filter, valueMm: .006, evidence: "小于0.006" } })).toBeTruthy();
  expect(matchesSpecThickness(30, filter)).toBe(true);
  expect(matchesSpecThickness(30, { ...filter, operator: "LT" })).toBe(false);
  expect(matchesSpecThickness(NaN, filter)).toBe(false);
});

const facts: LambdaFact[] = [
  { parameter: "LAMBDA", value: .005, unit: "W/(m·K)", subjectType: "PRODUCT_EQUIVALENT", subjectId: "product", productId: "product", name: "板甲", source: { kind: "CATALOG", id: "product" } },
  { parameter: "LAMBDA", value: .006, unit: "W/(m·K)", subjectType: "PRODUCT_EQUIVALENT", subjectId: "boundary", productId: "boundary", name: "板乙", source: { kind: "CATALOG", id: "boundary" } },
  { parameter: "LAMBDA", value: .001, unit: "W/(m·K)", subjectType: "MATERIAL_LAYER", subjectId: "layer", name: "板甲", source: { kind: "CONFIRMED_LAYER", id: "page", layerId: "layer" } },
];
const specs = [
  { id: "spec25", catalogProductId: "product", specCode: "板甲25", thicknessMm: "25", version: 2 },
  { id: "spec40", catalogProductId: "product", specCode: "板甲40", thicknessMm: "40", version: 1 },
  { id: "other", catalogProductId: "boundary", specCode: "板乙20", thicknessMm: "20", version: 1 },
];
it("λ与规格厚度必须在同一真实产品关联上相交，不能用其他产品或同名材料层凑条件", () => {
  const result = evaluateLambdaFacts({ ...previous, specThickness: filter }, facts, [], false, [], specs);
  expect(result.facts).toHaveLength(1);
  expect(result.facts[0]!.matchingSpecs).toEqual([{ id: "spec25", code: "板甲25", thicknessMm: 25, version: 2 }]);
  expect(renderLambdaAnswer(result)).toContain("板甲25（25mm，版本2）");
  expect(evaluateLambdaFacts({ ...previous, specThickness: { ...filter, operator: "LT", valueMm: 25 } }, facts, [], false, [], specs).facts).toHaveLength(0);
  expect(evaluateLambdaFacts({ ...previous, specThickness: filter }, facts, [], false, [], specs.filter(spec => spec.catalogProductId !== "product")).facts).toHaveLength(0);
  expect(evaluateLambdaFacts({ ...previous, specThickness: filter }, facts).facts).toHaveLength(0);
});
