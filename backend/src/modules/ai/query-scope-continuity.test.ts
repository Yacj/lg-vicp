import { expect, it } from "vitest";
import { pendingNeedForAnswer, mergePendingPageQuery, pendingPageCoverageIssues } from "./query-need.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { applySemanticQuery, type SemanticQuery } from "../thermal/semantic-query.js";

const entity = (field: "applicationPart" | "substrateMaterial", text: string): SemanticQuery["constraints"][number] => ({
  type: "ENTITY", operation: "SET", field, entityText: text, resolvedText: null, metric: null, operator: null, value: null,
  evidence: text, hard: true, confidence: .95 });
const thickness = (value: number): SemanticQuery["constraints"][number] => ({ type: "THICKNESS", operation: "SET", field: "substrateThickness",
  entityText: null, resolvedText: null, metric: null, operator: "EXACT", value, evidence: `${value}厚`, hard: true, confidence: .95 });
const page = (constraints: SemanticQuery["constraints"]): SemanticQuery => ({ queryMode: "NEW_QUERY", intent: "REFERENCE_LOOKUP",
  constraints, preferences: [], unresolved: [], confidence: .95 });
function pending(original: string) {
  const semantic = domainSemanticFixture(original, "REFERENCE_QUERY", { requestedEffect: "QUERY", readGoal: "SCHEMES",
    pageQuery: page([entity("substrateMaterial", "未知基层")]) });
  return pendingNeedForAnswer("root", original, semantic, undefined, undefined, false, undefined, ["applicationPart", "substrateMaterial"])!;
}
it("被覆盖校验发现却漏在模型提案中的明确部位，补材料/厚度后仍是查询硬条件", () => {
  const root = "外墙参考做法，基层还不确定", reply = "甲基层180厚，先看参考";
  const need = pending(root), merged = mergePendingPageQuery(page([entity("substrateMaterial", "甲基层"), thickness(180)]), need.pageQuery);
  const dictionary = { entities: [{ field: "substrateMaterial" as const, value: "甲基层", names: ["甲基层"] }], aliases: [] };
  const missingQuery = applySemanticQuery(`${root}\n${reply}`, merged, dictionary, undefined, { currentMessage: reply, contractVersion: 2 });
  expect(pendingPageCoverageIssues(missingQuery, merged, need).map(issue => issue.field)).toContain("applicationPart");
  expect(missingQuery.applicationPart).toBeUndefined();
  // 独立字段复核必须重述原问中的真实证据，Backend不凭一个部位裸词擅自补值或极性。
  merged.constraints.push(entity("applicationPart", "外墙"));
  const query = applySemanticQuery(`${root}\n${reply}`, merged, dictionary,
    undefined, { currentMessage: reply, contractVersion: 2 });
  expect(query.unresolved).toEqual([]);
  expect(pendingPageCoverageIssues(query, merged, need)).toEqual([]);
  expect(query).toMatchObject({ applicationPart: "EXTERNAL_WALL", substrateMaterial: "甲基层", substrateThickness: 180 });
  expect(query.conditionTrace).toContainEqual(expect.objectContaining({ field: "applicationPart", value: "EXTERNAL_WALL", classification: "HARD_CONSTRAINT" }));
});
it("名称澄清先于完整Query校验时，仍保存部位覆盖义务，不能确认名称后丢掉外墙", () => {
  const original = "薄抹灰外墙，先核对体系名称";
  const semantic = domainSemanticFixture(original, "REFERENCE_QUERY", { requestedEffect: "READ_ONLY", pageQuery: page([entity("systemHint", "薄抹灰外墙")]) });
  const need = pendingNeedForAnswer("root", original, semantic)!;
  expect(need.requiredPageFields).toContain("applicationPart");
  expect(need.pageQuery!.constraints.some(c => c.field === "applicationPart")).toBe(false);
  const merged = mergePendingPageQuery(page([entity("systemHint", "薄抹灰")]), need.pageQuery);
  expect(pendingPageCoverageIssues({ systemHint: "薄抹灰" }, merged, need).map(issue => issue.field)).toContain("applicationPart");
});
it("明确改变部位沿用既有SET规则，原问有多个部位或没有部位不能猜一个", () => {
  const need = pending("外墙参考做法，未知基层");
  const changed = mergePendingPageQuery(page([entity("applicationPart", "屋面")]), need.pageQuery);
  expect(changed.constraints.filter(c => c.field === "applicationPart").map(c => c.entityText)).toEqual(["屋面"]);
  expect(pending("外墙或屋面，未知基层").pageQuery?.constraints.some(c => c.field === "applicationPart")).toBe(false);
  expect(pending("未知基层的参考做法").pageQuery?.constraints.some(c => c.field === "applicationPart")).toBe(false);
});
