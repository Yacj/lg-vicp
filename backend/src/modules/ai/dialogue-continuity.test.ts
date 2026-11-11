import "dotenv/config";
import { expect, it } from "vitest";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { customerDomainClarification } from "./domain-clarification.js";
import { resolveProductParameterFocus } from "./product-parameter-focus.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
import { normalizeCurrentProjection } from "./ai-domain-semantic.js";

it.each(["甲保闻板", "隔音綿", "复合外模版"])("名称诊断只回显用户原文%s，不采用模型建议作为身份", name => {
  const message = `${name}的保温效果怎么样？`;
  const semantic = domainSemanticFixture(message, "PRODUCT_DISCOVERY", { ambiguity: [`“${name}”可能是某种正式产品的错字，未确认`],
    productQuery: { scope: "CATALOG", entityText: null, granularity: "CATALOG", evidence: message } });
  const before = structuredClone(semantic), answer = customerDomainClarification(semantic, message);
  expect(answer).toContain(name); expect(answer).toContain("确认一下名称"); expect(semantic).toEqual(before);
  expect(customerDomainClarification(semantic, "换个话题")).not.toContain(name);
  const rejected = applyDomainPolicy(message, { ...semantic, confidence: .6,
    guidance: { preferences: [{ kind: "INSULATION", operation: "SET", evidence: "保温效果" }], application: null, evidence: message } });
  expect(rejected.intent).toBe("CLARIFY"); expect(rejected.unresolved?.[0]).toContain(name);
});
it("本轮已明确的参数类型不再追问；缺少参照数值时不虚构匹配值", () => {
  for (const field of ["LAMBDA", "CORRECTION", "THICKNESS"] as const) {
    const result = resolveProductParameterFocus([], [], field);
    expect(result.error).toContain("还没列出具体数值"); expect(result.error).not.toContain("还是");
    expect(result.values).toBeUndefined();
  }
  const base = { field: "LAMBDA" as const, value: .012, unit: "W/(m·K)", scope: "CATALOG" as const,
    entityId: "board", entityName: "甲板", sourceKey: "catalog" };
  const focuses = [base, { ...base, scope: "MATERIAL_LAYER" as const, sourceKey: "page" }];
  expect(resolveProductParameterFocus(focuses, focuses, "LAMBDA").error).toContain("不能混着比较");
});
it("单条候选的来源和分层投影读取不冒充比较；真正的比较请求仍保留原门禁", () => {
  const message = "把刚才的来源和各层材料列出来";
  const p = domainSemanticFixture(message, "REFERENCE_REFINE", { relation: "CONTINUE", effectRequest: null,
    readGoal: "SCHEMES", referenceReadFields: ["layers", "notes"], referenceTime: "CURRENT",
    queryBasis: { scope: "CURRENT_REFERENCE", evidence: message }, reference: { scope: "LAST_VISIBLE_CANDIDATES", revision: 2, items: [] },
    pageQuery: { intent: "REFERENCE_LOOKUP", queryMode: "REFINE_QUERY", confidence: .95,
      constraints: [], preferences: [], unresolved: [], readFields: ["layers", "notes"] } });
  const current = { thicknesses: [25], queryScopeCurrent: true, candidateCount: 1 };
  const read = normalizeCurrentProjection(p, current);
  expect(read.intent).toBe("REFERENCE_DETAIL"); expect(read.pageQuery).toBeNull();
  expect(applyDomainPolicy(message, read).mutation).toBe("NONE");
  expect(normalizeCurrentProjection(p, { ...current, candidateCount: 2 }).intent).toBe("COMPARE_CANDIDATES");
  const compare = domainSemanticFixture("比较这两套", "COMPARE_CANDIDATES");
  expect(normalizeCurrentProjection(compare, current)).toBe(compare);
});
