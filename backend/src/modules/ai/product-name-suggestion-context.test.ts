import "dotenv/config";
import { expect, it } from "vitest";
import { previousProductNameSuggestion, previousProductQueryContext } from "./product-consultation-context.js";
import { suggestConsultationNames } from "./consultation-name.js";
import { pendingNeedForAnswer } from "./query-need.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
const scope = { id: "conversation", userId: "owner", projectId: null, clientApp: "H5" }, now = Date.now();
const row = { id: "message", createdAt: new Date(now), metadata: { queryScope: scope, backendDecision: {
  domainIntent: "CLARIFY", productQueryDiagnostics: { reason: "NAME_UNRESOLVED", scope: {
    scope: "IDENTITY", entityText: "名称误拼", granularity: "PRODUCT", evidence: "介绍名称误拼" },
    suggestions: [{ name: "资料中的名称", matchedName: "资料中的名称" }] } } } };
it("低置信错名只保存提示与原词，下一轮可确认唯一建议，不签发身份", () => {
  expect(previousProductQueryContext([row], scope, now)).toMatchObject({ nameResolved: false, query: { entityText: "名称误拼" } });
  expect(previousProductNameSuggestion([row], scope, now)?.name).toBe("资料中的名称");
});
it("提示不能跨用户、项目、过期或换话题恢复；多个近似名称不能自动选择", () => {
  expect(previousProductNameSuggestion([row], { ...scope, userId: "other" }, now)).toBeUndefined();
  expect(previousProductNameSuggestion([row], { ...scope, projectId: "another" } as never, now)).toBeUndefined();
  expect(previousProductNameSuggestion([row], scope, now + 25 * 3600_000)).toBeUndefined();
  expect(previousProductNameSuggestion([{ ...row, metadata: {} }], scope, now)).toBeUndefined();
  const ambiguous = structuredClone(row); ambiguous.metadata.backendDecision.productQueryDiagnostics.suggestions.push({ name: "另一名称", matchedName: "另一名称" });
  expect(previousProductNameSuggestion([ambiguous], scope, now)).toBeUndefined();
});
it("只对已取出的名称提示，不从整句背景猜名称，不能删除数字差异", () => {
  expect(suggestConsultationNames("甲保闻板", ["甲保温板", "完全不同的材料"])).toContain("甲保温板");
  expect(suggestConsultationNames("甲保闻板那种做法", ["甲保温板"])).toEqual([]);
  expect(suggestConsultationNames("35型甲保闻板", ["25型甲保温板"])).toEqual([]);
});
it("纯名称澄清使用产品读取目的，数值待查需求不能被标成普通产品介绍", () => {
  const message = "介绍甲保闻板", semantic = domainSemanticFixture(message, "PRODUCT_DISCOVERY", {
    readGoal: "PRODUCTS", productQuery: { scope: "IDENTITY", entityText: "甲保闻板", granularity: "PRODUCT", evidence: message } });
  expect(pendingNeedForAnswer("root", message, semantic)?.purpose).toBe("PRODUCT_NAME");
  expect(pendingNeedForAnswer("root", message + "小于0.35", semantic)?.purpose).toBeUndefined();
});
