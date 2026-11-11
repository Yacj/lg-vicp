import "dotenv/config";
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), history: vi.fn(), read: vi.fn() }));
vi.mock("./solution-state.service.js", () => ({ assertSolutionAccess: mocks.access }));
vi.mock("./reference-fact-history.js", () => ({ readReferenceFactHistory: mocks.history }));
vi.mock("./ai-reference-pages.service.js", async original => ({ ...await original<typeof import("./ai-reference-pages.service.js")>(), readConsumableReferencePages: mocks.read }));
import { explainReadOnlyReferenceAvailability } from "./read-only-reference-availability.service.js";
import { toReferencePageBlock } from "./ai-reference-pages.service.js";
import { formatConfirmedLookupAnswer } from "../knowledge/knowledge-test-reference.js";
import { renderConfirmedPageComparison } from "./confirmed-page-comparison.js";
import { buildKnowledgePageRenderModel } from "../../shared/knowledge-page-render.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { domainDecision } from "./ai-domain-turn-decision.js";
const fixture = JSON.parse(readFileSync(new URL("../../../tests/fixtures/confirmed-source-page-labels.json", import.meta.url), "utf8"));
const versionId = "b93a1099-4f32-45b4-8683-b3a3ef5bb64e";
function setup() {
  const source = fixture.pages.find((page: any) => page.physicalPageNumber === 3);
  const row = { page: { id: source.pageId, documentId: "doc", versionId, physicalPageNumber: 3, metadata: { confirmedStructuredData: structuredClone(source.data) } },
    document: { id: "doc", title: "受控原表" } };
  const model = buildKnowledgePageRenderModel(source.pageId, source.data)!;
  const construction = model.constructions.find(c => c.options.some(o => o.thicknessMm === 190))!, option = construction.options.find(o => o.thicknessMm === 190)!;
  const conversation = { id: "c", userId: "u", projectId: null, clientApp: "c_app" };
  const history: any[] = [{ id: "source", createdAt: new Date(), metadata: { queryScope: conversation,
    referencePages: [{ documentId: "doc", pageId: source.pageId, versionId, matches: [{ pageId: source.pageId, constructionId: construction.constructionId,
      optionId: option.optionId, confirmedRevision: model.confirmedRevision, fieldKeys: ["thicknessMm", "kValue"] }] }] } }];
  const message = "就用刚才那条，帮我定下来";
  const semantic = domainSemanticFixture(message, "SOLUTION_ACTION", { relation: "CONTINUE", referenceTime: "CURRENT",
    reference: { scope: "LAST_VISIBLE_CANDIDATES", revision: null, items: [] } });
  const ctx: any = { app: { db: {}, storage: {}, log: { warn: vi.fn() } }, conversation, user: { id: "u", clientType: "C_APP" }, userMessage: message,
    taskState: { taskType: "GENERAL", confirmedPageLookup: { conversationId: "c", userId: "u", projectId: null, clientApp: "c_app", sourceMessageId: "source",
      createdAt: new Date().toISOString(), query: { documentIds: ["doc"], knowledgeVersionIds: [versionId], thicknessMm: 190, filters: [] } } },
    domainDecision: { ...domainDecision("SOLUTION_ACTION", message), semantic }, onEvent: vi.fn() };
  mocks.history.mockResolvedValue(history); mocks.read.mockResolvedValue([row]);
  return { ctx, history, row, model };
}
beforeEach(() => { vi.resetAllMocks(); mocks.access.mockResolvedValue({ projectId: null }); });
it("报告冻结必须精确定位当前来源，解释用的模糊时间不能签发报告资料", async () => {
  const { ctx } = setup();
  ctx.domainDecision.semantic.intent = "REPORT_REQUEST";
  expect((await explainReadOnlyReferenceAvailability(ctx, "REPORT"))?.pages).toHaveLength(1);
  ctx.domainDecision.semantic.referenceTime = "UNCERTAIN";
  expect(await explainReadOnlyReferenceAvailability(ctx, "REPORT")).toBeUndefined();
});
it("唯一可见原表的采用失败说明带回当前核验疑点，保持原值且不创建候选", async () => {
  const { ctx, row } = setup(), before = structuredClone(ctx.taskState), dataBefore = structuredClone(row);
  const result = await explainReadOnlyReferenceAvailability(ctx);
  expect(result?.answer).toContain("190mm"); expect(result?.answer).toContain("15mm"); expect(result?.answer).toContain("疑点");
  expect(result?.answer).toContain("不能直接定为正式方案"); expect(result?.answer).toContain("不用重复");
  expect(result?.sourceMessageId).toBe("source"); expect(ctx.taskState).toEqual(before); expect(row).toEqual(dataBefore); expect(ctx.onEvent).not.toHaveBeenCalled();
});
it("同一档位的多个字段引用不误报为多条资料，原引用仍逐项核验", async () => {
  const { ctx, history } = setup();
  const matches = history[0].metadata.referencePages[0].matches;
  matches.push(structuredClone(matches[0]));
  const result = await explainReadOnlyReferenceAvailability(ctx);
  expect(result?.answer).toContain("原表厚度190mm");
  expect(result?.answer).not.toContain("2条原表记录");
  matches[1].confirmedRevision = "withdrawn";
  expect(await explainReadOnlyReferenceAvailability(ctx)).toBeUndefined();
});
it.each(["kValue", "layers"] as const)("仅追问%s也必须展示实际来源疑点；比较沿用同一疑点", async field => {
  const { ctx, row, history } = setup(), page = await toReferencePageBlock(ctx.app, row as any);
  const stored = history[0].metadata.referencePages[0]; page.matches = stored.matches.map((match: any) => ({ ...match, summary: {}, highlights: [] }));
  const before = structuredClone(row), id = stored.matches[0].optionId;
  const answer = formatConfirmedLookupAnswer([page], [id], [], { readOnlyPageFacts: true, totalMatched: 1, readFields: [field] });
  expect(answer).toContain("190mm"); expect(answer).toContain("15mm"); expect(answer).toContain("资料疑点");
  expect(renderConfirmedPageComparison([page])).toContain("资料疑点"); expect(row).toEqual(before);
});
it("另一类导热系数来源疑点也随参数读取展示，不依赖某厚度或句式", async () => {
  const { ctx } = setup(), source = fixture.pages.find((page: any) => page.physicalPageNumber === 6);
  const page = await toReferencePageBlock(ctx.app, { page: { id: source.pageId, documentId: "doc", versionId, physicalPageNumber: 6, metadata: { confirmedStructuredData: source.data } }, document: { id: "doc", title: "受控原表" } } as any);
  const ids = page.renderModel!.constructions.flatMap(c => c.options.map(o => o.optionId));
  const answer = formatConfirmedLookupAnswer([page], ids, [], { readOnlyPageFacts: true, totalMatched: ids.length, readFields: ["kValue"] });
  expect(answer).toContain("0.0012"); expect(answer).toContain("疑点");
});
it("连续坚持采用仍绑定原实际消息，解释不刷新原查询或授予正式资格", async () => {
  const { ctx, history } = setup();
  history.unshift({ id: "notice", createdAt: new Date(), metadata: { queryScope: ctx.conversation, readOnlyReferenceSourceMessageId: "source" } });
  expect((await explainReadOnlyReferenceAvailability(ctx))?.sourceMessageId).toBe("source");
  expect(ctx.taskState.lastReferenceLookup).toBeUndefined();
});
it.each(["UNCERTAIN", "EARLIER"])("%s只能解释精确绑定的最近资料，不能认定已选择或借旧历史补身份", async time => {
  const { ctx } = setup(); ctx.domainDecision.semantic.referenceTime = time;
  const before = structuredClone(ctx.taskState);
  expect((await explainReadOnlyReferenceAvailability(ctx))?.answer).toContain("如果你指的是最近展示的资料");
  expect(ctx.taskState).toEqual(before); expect(ctx.onEvent).not.toHaveBeenCalled();
  delete ctx.taskState.confirmedPageLookup.sourceMessageId;
  expect(await explainReadOnlyReferenceAvailability(ctx)).toBeUndefined();
});
it("兼容旧失败会话只读回看已展示记录，不猜补丢失的查询条件", async () => {
  const { ctx, history } = setup(); delete ctx.taskState.confirmedPageLookup;
  history.unshift({ id: "failed", createdAt: new Date(), metadata: { queryScope: ctx.conversation, backendDecision: { domainIntent: "SOLUTION_ACTION", relation: "CONTINUE",
    requestedEffect: "STATE_MUTATION", solutionStateMutated: false, reportQueued: false, semanticReference: { scope: "LAST_VISIBLE_CANDIDATES", revision: null } } } });
  const result = await explainReadOnlyReferenceAvailability(ctx);
  expect(result?.sourceMessageId).toBe("source"); expect(result?.lookup).toBeUndefined(); expect(ctx.taskState.confirmedPageLookup).toBeUndefined();
});
it.each(["expired", "sourceExpired", "sourceFuture", "user", "client", "project", "scope", "position", "earlier", "revision", "withdrawn", "numericChanged", "topic", "formal", "candidateRevision", "unknownSource", "interveningTopic", "newThickness"])("%s不能用只读解释跨越来源或权限边界", async failure => {
  const { ctx, history, row } = setup();
  if (failure === "expired") ctx.taskState.confirmedPageLookup.createdAt = new Date(0).toISOString();
  if (failure === "sourceExpired") history[0].createdAt = new Date(0);
  if (failure === "sourceFuture") history[0].createdAt = new Date(Date.now() + 3600_000);
  if (failure === "user") history[0].metadata.queryScope = { ...ctx.conversation, userId: "other" };
  if (failure === "client") history[0].metadata.queryScope = { ...ctx.conversation, clientApp: "pc_ai" };
  if (failure === "project") mocks.access.mockResolvedValue({ projectId: "other" });
  if (failure === "scope") delete history[0].metadata.queryScope;
  if (failure === "position") ctx.domainDecision.semantic.reference.items = [{ type: "POSITION", value: 1, evidence: "第一条" }];
  if (failure === "earlier") { ctx.domainDecision.semantic.referenceTime = "EARLIER"; delete ctx.taskState.confirmedPageLookup.sourceMessageId; }
  if (failure === "revision") history[0].metadata.referencePages[0].matches[0].confirmedRevision = "old";
  if (failure === "withdrawn") mocks.read.mockResolvedValue([]);
  if (failure === "numericChanged") row.page.metadata.confirmedStructuredData.systems[0].options[0].thicknessMm += 1;
  if (failure === "topic") ctx.domainDecision.semantic.relation = "SWITCH_TOPIC";
  if (failure === "formal") ctx.taskState.lastReferenceLookup = { candidates: [{ id: "formal" }] };
  if (failure === "candidateRevision") ctx.candidateQueryRevision = 1;
  if (failure === "unknownSource") ctx.taskState.confirmedPageLookup.sourceMessageId = "missing";
  if (failure === "interveningTopic") history.unshift({ id: "new", createdAt: new Date(), metadata: { queryScope: ctx.conversation, backendDecision: { domainIntent: "PRODUCT_DETAIL" } } });
  if (failure === "newThickness") ctx.domainDecision.semantic.reference.items = [{ type: "THICKNESS", value: 999, evidence: "999mm" }];
  expect(await explainReadOnlyReferenceAvailability(ctx)).toBeUndefined(); expect(ctx.onEvent).not.toHaveBeenCalled();
});
