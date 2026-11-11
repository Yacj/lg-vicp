import { describe, expect, it } from "vitest";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { guidanceQueryBase, mergeGuidance, previousGuidance } from "./consultation-guidance.js";
import { acceptNameSuggestion, dictionaryWithNameBindings, nameSuggestionQuestion, suggestConsultationNames } from "./consultation-name.js";
import { applySemanticQuery } from "../thermal/semantic-query.js";
import { describeReferenceAdjustment } from "./reference-adjustment.js";
import { normalizeCurrentProjection } from "./ai-domain-semantic.js";
import type { ReferenceLookupCandidate } from "./conversation-task.js";

describe("日常选材偏好", () => {
  const message = "帮我看看保温好一点的产品";
  const semantic = domainSemanticFixture(message, "PRODUCT_DISCOVERY", { relation: "NEW", reference: { scope: "NONE", revision: null, items: [] },
    productQuery: { scope: "CATALOG", entityText: null, granularity: "CATALOG", evidence: message },
    guidance: { preferences: [{ kind: "INSULATION", operation: "SET", evidence: "保温好一点" }], application: null, evidence: message } });
  it("只保存偏好，不制造热工限值；继续补充部位和薄厚时保留原偏好", () => {
    const first = mergeGuidance(message, semantic)!;
    const next = mergeGuidance("外墙，别太厚", { ...semantic, relation: "CONTINUE", evidence: "外墙，别太厚", guidance: {
      preferences: [{ kind: "THIN", operation: "SET", evidence: "别太厚" }], application: { value: "EXTERNAL_WALL", evidence: "外墙" }, evidence: "外墙，别太厚" } }, first)!;
    expect(next.preferences).toEqual(["INSULATION", "THIN"]);
    expect(guidanceQueryBase(next)).toEqual({ applicationPart: "EXTERNAL_WALL", preferences: { preferThinner: true } });
    expect(guidanceQueryBase(next)).not.toHaveProperty("filters");
  });
  it("不允许探索入口吞掉数值、身份或操作", () => {
    expect(mergeGuidance("K低于0.28的保温产品", semantic)).toBeUndefined();
    expect(mergeGuidance(message, { ...semantic, requestedEffect: "STATE_MUTATION" })).toBeUndefined();
    expect(mergeGuidance(message, { ...semantic, confidence: .5 })).toBeUndefined();
    expect(mergeGuidance(message, { ...semantic, productQuery: { ...semantic.productQuery!, scope: "IDENTITY" } })).toBeUndefined();
  });
  it("跨用户、项目、客户端、过期及换题不能恢复旧偏好", () => {
    const scope = { id: "c", userId: "u", clientApp: "C_APP", projectId: null };
    const row = { createdAt: new Date(), metadata: { queryScope: scope, backendDecision: { guidanceContext: mergeGuidance(message, semantic) } } };
    expect(previousGuidance([row], scope)?.preferences).toEqual(["INSULATION"]);
    expect(previousGuidance([row], { ...scope, userId: "other" })).toBeUndefined();
    expect(previousGuidance([row], { ...scope, clientApp: "PC_AI" })).toBeUndefined();
    expect(previousGuidance([row], { ...scope, projectId: "other" })).toBeUndefined();
    expect(previousGuidance([row], scope, Date.now() + 25 * 3600_000)).toBeUndefined();
    expect(mergeGuidance("换个话题", { ...semantic, guidance: null, relation: "SWITCH_TOPIC" }, mergeGuidance(message, semantic))).toBeUndefined();
  });
});
describe("动态名称建议", () => {
  it("对未预置的名称、多处错字和字母颠倒给建议，正常名称不纠正", () => {
    expect(suggestConsultationNames("薄膜会", ["薄抹灰", "装饰板"])).toEqual(["薄抹灰"]);
    expect(suggestConsultationNames("真空绝热扳", ["真空绝热板", "岩棉板"])).toEqual(["真空绝热板"]);
    expect(suggestConsultationNames("VLCP", ["VICP"])).toEqual(["VICP"]);
    expect(suggestConsultationNames("薄抹灰", ["薄抹灰"])).toEqual([]);
    expect(suggestConsultationNames("彩色玻璃", ["薄抹灰", "真空绝热板"])).toEqual([]);
    expect(suggestConsultationNames("保温板35", ["保温板25"])).toEqual([]);
  });
  it("多个近似名称明确提供选择，肯定不能擅选；附带条件不能当封闭确认", () => {
    const suggestion = { field: "systemHint" as const, original: "复合保温扳", options: ["复合保温板", "复合保温毡"] };
    expect(nameSuggestionQuestion(suggestion)).toContain("你想查哪一种");
    expect(acceptNameSuggestion("对", suggestion)).toBeUndefined();
    expect(acceptNameSuggestion("第二个", suggestion)?.name).toBe("复合保温毡");
    expect(acceptNameSuggestion("对，改成K小于0.2", { ...suggestion, options: ["复合保温板"] })).toBeUndefined();
    expect(acceptNameSuggestion("不是", { ...suggestion, options: ["复合保温板"] })).toBeUndefined();
  });
  it("确认后的会话别名只绑定当前正式词；数值和严格范围不变，不改全局词典", () => {
    const dictionary = { entities: [{ field: "systemId" as const, value: "system", names: ["薄抹灰"] }], aliases: [] };
    const binding = acceptNameSuggestion("对", { field: "systemHint", original: "薄膜会", options: ["薄抹灰"] })!;
    const current = dictionaryWithNameBindings(dictionary, [binding]);
    const query = applySemanticQuery("薄膜会K小于0.35", { intent: "REFERENCE_LOOKUP", queryMode: "NEW_QUERY", confidence: .95,
      constraints: [{ type: "ENTITY", field: "systemHint", operation: "SET", entityText: "薄膜会", resolvedText: null, operator: null, metric: null, value: null, evidence: "薄膜会", hard: true, confidence: .7 },
        { type: "METRIC", field: null, entityText: null, resolvedText: null, metric: "K", operation: "SET", operator: "LT", value: .35, evidence: "K小于0.35", hard: true, confidence: .95 }], preferences: [], unresolved: [] }, current, undefined, { contractVersion: 2 });
    expect(query.systemHint).toBe("薄抹灰");
    expect(query.filters).toMatchObject([{ metric: "K", targetValue: .35, mode: "LT" }]);
    expect(dictionary.aliases).toEqual([]);
    expect(dictionaryWithNameBindings({ entities: [], aliases: [] }, [binding]).aliases).toEqual([]);
  });
});
it("厚度调整只比较同构造与基层，缺档、冲突或跨基层均不编造提升幅度", () => {
  const baseline = { id: "a", sourceType: "REFERENCE", schemeId: "scheme", systemId: "system", sourcePageId: "page",
    substrateMaterial: "墙体", substrateThickness: 200, specClass: "I", thicknessMm: 25, kValue: .3 } as ReferenceLookupCandidate;
  expect(describeReferenceAdjustment(baseline, [{ ...baseline, id: "b", thicknessMm: 35, kValue: .24 }], 35)).toContain("约20%");
  expect(describeReferenceAdjustment(baseline, [{ ...baseline, substrateMaterial: "别的墙", thicknessMm: 35, kValue: .24 }], 35)).toContain("暂时不能准确");
  expect(describeReferenceAdjustment(baseline, [], 35)).toContain("25mm那套做法加厚到35mm");
});
it("当前做法的参数读取与SCHEMES共用只读合同；有新条件时不能当成读取而丢掉", () => {
  const semantic = domainSemanticFixture("给我看看有哪些参数", "REFERENCE_REFINE", { relation: "CONTINUE", effectRequest: null, readGoal: "PARAMETERS",
    referenceReadFields: ["kValue", "layers"], reference: { scope: "LAST_VISIBLE_CANDIDATES", revision: 1, items: [] },
    pageQuery: { intent: "REFERENCE_LOOKUP", queryMode: "REFINE_QUERY", confidence: .95, constraints: [], preferences: [], unresolved: [], readFields: ["kValue", "layers"] } });
  expect(normalizeCurrentProjection(semantic)).toMatchObject({ requestedEffect: "READ_ONLY", pageQuery: null, referenceReadFields: ["kValue", "layers"] });
  const changed = { ...semantic, pageQuery: { ...semantic.pageQuery!, constraints: [{ type: "THICKNESS" as const, field: null, entityText: null, resolvedText: null,
    metric: null, operation: "SET" as const, operator: "EXACT" as const, value: 35, evidence: "35mm", confidence: .95, hard: true }] } };
  expect(normalizeCurrentProjection(changed, { thicknesses: [25], queryScopeCurrent: true }).pageQuery?.constraints[0]?.value).toBe(35);
});
