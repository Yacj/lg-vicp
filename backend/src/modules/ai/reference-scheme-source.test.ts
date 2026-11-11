import "dotenv/config";
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ access: vi.fn(), history: vi.fn(), pages: vi.fn(), candidates: vi.fn(), catalog: vi.fn(), knowledge: vi.fn(), conflicts: vi.fn(), query: vi.fn() }));
vi.mock("./solution-candidate-query.service.js", () => ({ querySolutionCandidates: m.query }));
vi.mock("./candidate-availability.service.js", () => ({ explainCandidateAvailability: m.conflicts }));
vi.mock("./solution-state.service.js", () => ({ assertSolutionAccess: m.access }));
vi.mock("./reference-fact-history.js", () => ({ readReferenceFactHistory: m.history }));
vi.mock("./read-only-reference-availability.service.js", () => ({ explainReadOnlyReferenceAvailability: m.pages }));
vi.mock("./reference-candidate-resolver.service.js", () => ({ resolveCandidateReference: m.candidates }));
vi.mock("./product-read.service.js", () => ({ searchProductCatalog: m.catalog }));
vi.mock("./product-knowledge-facts.js", async original => ({ ...await original<typeof import("./product-knowledge-facts.js")>(), readProductKnowledgeItems: m.knowledge }));
import { loadReferenceSchemeSource, prepareReferenceSchemeAnswer } from "./reference-scheme-source.service.js";
import { buildProductAnswerFacts } from "./product-answer.js";
import { applyDomainPolicy } from "./ai-domain-policy.js";
import { domainSemanticFixture } from "./domain-semantic.fixture.js";
import { parseConversationTaskState } from "./conversation-task.js";
let ctx: any, row: any, product: any;
beforeEach(() => {
  vi.resetAllMocks();
  const conversation = { id: "conversation", userId: "user", projectId: null, clientApp: "c_app" };
  product = { id: "p", name: "已登记保温板", summary: null, productType: "保温板", specClass: null, thermalConductivity: .005,
    correctionFactor: 1.25, thicknessOptionsMm: [25], specifications: [], knowledgeDocumentIds: [] };
  row = { id: "source", createdAt: new Date(), metadata: { queryScope: structuredClone(conversation), backendDecision: { domainIntent: "PRODUCT_DETAIL",
    productQueryDiagnostics: { reason: "CATALOG_MATCH" }, productAnswerFacts: buildProductAnswerFacts({ products: [product], sources: [], hasMore: false }) } } };
  ctx = { app: {}, conversation, user: { id: "user" }, userMessage: "把刚才查到的板材整理成PDF", domainDecision: { semantic: {
    relation: "CONTINUE", referenceTime: "CURRENT", reference: { scope: "NONE", items: [] } } }, taskState: {} };
  m.access.mockResolvedValue(conversation); m.history.mockResolvedValue([row]); m.pages.mockResolvedValue(undefined);
  m.catalog.mockResolvedValue({ products: [product], sources: [], hasMore: false }); m.knowledge.mockResolvedValue([]);
});
it("紧邻真实产品读取可整理报告；缺用途和工程构造时保留具体限制", async () => {
  const source = await loadReferenceSchemeSource(ctx);
  expect(source?.sourceMessageId).toBe("source"); expect(JSON.stringify(source?.sections)).toContain("0.005");
  expect(JSON.stringify(source?.sections)).toContain("25"); expect(source?.issues.join("")).toContain("项目实际构造");
  expect(m.catalog).toHaveBeenCalledWith(ctx, { productIds: ["p"] });
});
it.each(["foreign-user", "foreign-client", "foreign-project", "expired", "future", "topic-changed", "earlier", "uncertain", "unresolved-name"])("拒绝%s，不从旧产品或聊天文字补报告事实", async kind => {
  if (kind === "foreign-user") row.metadata.queryScope.userId = "other";
  if (kind === "foreign-client") row.metadata.queryScope.clientApp = "pc_ai";
  if (kind === "foreign-project") row.metadata.queryScope.projectId = "other";
  if (kind === "expired") row.createdAt = new Date(Date.now() - 25 * 3600_000);
  if (kind === "future") row.createdAt = new Date(Date.now() + 60000);
  if (kind === "topic-changed") row.metadata.backendDecision.domainIntent = "GENERAL";
  if (kind === "earlier") ctx.domainDecision.semantic.referenceTime = "EARLIER";
  if (kind === "uncertain") ctx.domainDecision.semantic.referenceTime = "UNCERTAIN";
  if (kind === "unresolved-name") row.metadata.backendDecision.productQueryDiagnostics.reason = "NAME_UNRESOLVED";
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
it.each(["withdrawn", "lambda-changed", "thickness-changed", "name-changed"])("产品%s时不沿用旧参数生成文件", async kind => {
  if (kind === "withdrawn") m.catalog.mockResolvedValue({ products: [], sources: [], hasMore: false });
  if (kind === "lambda-changed") product.thermalConductivity = .008;
  if (kind === "thickness-changed") product.thicknessOptionsMm = [35];
  if (kind === "name-changed") product.name = "另一个名称";
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
it("旧构造候选不抢走最新产品读取目标", async () => {
  ctx.taskState.lastReferenceLookup = { candidates: [{ id: "old" }] };
  expect((await loadReferenceSchemeSource(ctx))?.sourceMessageId).toBe("source");
  expect(m.candidates).not.toHaveBeenCalled();
});
it("正式规格映射冲突可以冻结两处原值，不能自动选一个或变成正式候选", async () => {
  row.metadata.backendDecision.domainIntent = "REFERENCE_QUERY";
  ctx.taskState.lastReferenceLookup = { candidateQueryRevision: 2, candidates: [] };
  m.conflicts.mockResolvedValue({ sourceMessageId: "source", queryRevision: 2, readOnlyCatalog: { references: [{ label: "分层参考做法", thicknessMm: 35, fingerprint: "source-proof",
    conflict: { field: "THICKNESS", observations: [{ label: "原表厚度", value: 35, source: { title: "已发布参考表", version: 1 } },
      { label: "关联规格厚度", value: 25, source: { title: "已发布规格", version: 1 } }] } }] } });
  const result = await loadReferenceSchemeSource(ctx);
  expect(result?.sections[0]?.table?.rows.map(row => row[1])).toEqual(["35 mm", "25 mm"]);
  expect(result?.issues.join("")).toContain("不将其中一个数值当作正式工程参数");
  expect(m.candidates).not.toHaveBeenCalled();
  ctx.domainDecision.semantic.reportSource = { kind: "SOURCE_CONFLICT", evidence: ctx.userMessage };
  ctx.domainDecision.semantic.referenceTime = "UNCERTAIN";
  expect((await loadReferenceSchemeSource(ctx))?.provenance).toMatchObject({ sourceBinding: "CURRENT_QUERY_UNIQUE_CONFLICT", queryRevision: 2 });
  ctx.domainDecision.semantic.referenceTime = "EARLIER";
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
  ctx.domainDecision.semantic.referenceTime = "CURRENT";
  m.conflicts.mockResolvedValue(undefined);
  row.metadata.backendDecision.productAnswerFacts = undefined;
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
it("先整理文字方案，再请求PDF时只恢复紧邻资料身份，不刷新原读取时效", async () => {
  const original = structuredClone(row), before = new Date(row.createdAt);
  ctx.domainDecision = { intent: "SOLUTION_ACTION", mutation: "SOLUTION", semantic: { ...ctx.domainDecision.semantic,
    intent: "SOLUTION_ACTION", confidence: .95, requestedEffect: "STATE_MUTATION", solutionOperation: "SELECT", ambiguity: [], unresolved: false,
    effectRequest: { direct: true, polarity: "AFFIRMATIVE", speechAct: "REQUEST", evidence: ctx.userMessage } } };
  const plan = await prepareReferenceSchemeAnswer(ctx);
  expect(plan?.answer).toContain("参考方案"); expect(plan?.answer).toContain("0.005"); expect(plan?.sourceMessageId).toBe("source");
  const intermediate = { id: "plan", createdAt: new Date(), metadata: { queryScope: original.metadata.queryScope,
    referencePlanSourceMessageId: "source", backendDecision: { domainIntent: "SOLUTION_ACTION", solutionStateMutated: false, reportQueued: false } } };
  m.history.mockResolvedValue([intermediate, original]);
  expect((await loadReferenceSchemeSource(ctx))?.sourceMessageId).toBe("source"); expect(original.createdAt).toEqual(before);
  original.createdAt = new Date(Date.now() - 25 * 3600_000);
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
it.each(["NEGATIVE", "QUOTED", "REMOVE", "LOW_CONFIDENCE"])("文字参考方案不把%s当成用户当前的采用请求", async kind => {
  ctx.domainDecision = { intent: "SOLUTION_ACTION", mutation: "SOLUTION", semantic: { ...ctx.domainDecision.semantic,
    intent: "SOLUTION_ACTION", requestedEffect: "STATE_MUTATION", confidence: kind === "LOW_CONFIDENCE" ? .7 : .95,
    solutionOperation: kind === "REMOVE" ? "REMOVE" : "SELECT", ambiguity: [], unresolved: false,
    effectRequest: { direct: kind !== "QUOTED", polarity: kind === "NEGATIVE" ? "NEGATIVE" : "AFFIRMATIVE", speechAct: "REQUEST", evidence: ctx.userMessage } } };
  expect(await prepareReferenceSchemeAnswer(ctx)).toBeUndefined();
  expect(m.catalog).not.toHaveBeenCalled();
});
it("差异资料类别须有本轮逐字证据，不能把它伪装成已确认方案范围", () => {
  const message = "把厚度不一致的记录做成参考PDF";
  const semantic = domainSemanticFixture(message, "REPORT_REQUEST", { reportSource: { kind: "SOURCE_CONFLICT", evidence: "厚度不一致的记录" } });
  expect(applyDomainPolicy(message, semantic).intent).toBe("REPORT_REQUEST");
  expect(applyDomainPolicy(message, { ...semantic, reportSource: { kind: "SOURCE_CONFLICT", evidence: "其他资料" } }).policyReason).toBe("REPORT_SOURCE_INVALID");
  expect(applyDomainPolicy(message, { ...semantic, reference: { ...semantic.reference, scope: "CURRENT_CONFIRMED" } }).policyReason).toBe("REPORT_SOURCE_INVALID");
});
function scopedConflictSetup() {
  const scope = { query: { thicknessMm: 35 }, createdAt: new Date().toISOString(), sourceMessageId: "source",
    conversationId: ctx.conversation.id, userId: ctx.user.id, clientApp: ctx.conversation.clientApp, projectId: null };
  ctx.taskState = parseConversationTaskState({ taskType: "GENERAL", referenceReportReadContext: scope });
  ctx.domainDecision.semantic.reportSource = { kind: "SOURCE_CONFLICT", evidence: ctx.userMessage };
  const conflict = { kind: "SPEC_THICKNESS_MISMATCH", subject: "internal-code", displayName: "分层参考做法", field: "THICKNESS", usage: "READ_ONLY",
    observations: [{ label: "参考表中的保温厚度", value: 35, source: { title: "参考表", version: 1 } }, { label: "关联规格的板厚", value: 25, source: { title: "规格", version: 1 } }] };
  row.metadata.referenceReportReadContext = scope; row.metadata.backendDecision.domainIntent = "REFERENCE_QUERY";
  row.metadata.backendDecision.referenceQueryDiagnostics = { dataConflicts: [conflict] };
  m.query.mockResolvedValue({ queryDiagnostics: { dataConflicts: [structuredClone(conflict)] } });
  return { scope, conflict };
}
it("零正式候选仍保留实际读取范围，参考报告重新读取同一查询及差异证据", async () => {
  const { scope } = scopedConflictSetup();
  expect(ctx.taskState.lastReferenceLookup).toBeUndefined();
  const result = await loadReferenceSchemeSource(ctx);
  expect(result?.sourceMessageId).toBe("source"); expect(result?.sections[0]?.table?.rows.map(r => r[1])).toEqual(["35 mm", "25 mm"]);
  expect(m.query).toHaveBeenCalledWith(ctx, expect.objectContaining(scope.query));
  const continued = { id: "failed-attempt", createdAt: new Date(), metadata: { queryScope: row.metadata.queryScope,
    referenceReportReadContext: scope, backendDecision: { domainIntent: "REPORT_REQUEST" } } };
  m.history.mockResolvedValue([continued, row]);
  expect((await loadReferenceSchemeSource(ctx))?.sourceMessageId).toBe("source");
  ctx.domainDecision.semantic.relation = "NEW";
  expect((await loadReferenceSchemeSource(ctx))?.sourceMessageId).toBe("source");
  ctx.domainDecision.semantic.relation = "SWITCH_TOPIC";
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
it.each(["changed-value", "withdrawn", "other-user", "topic-gap", "expired", "different-query"])("差异读取上下文%s不能复活旧资料或扩大范围", async kind => {
  const { conflict } = scopedConflictSetup();
  if (kind === "changed-value") { const changed = structuredClone(conflict); changed.observations[0]!.value = 40; m.query.mockResolvedValue({ queryDiagnostics: { dataConflicts: [changed] } }); }
  if (kind === "withdrawn") m.query.mockResolvedValue({ queryDiagnostics: { dataConflicts: [] } });
  if (kind === "other-user") row.metadata.queryScope.userId = "other";
  if (kind === "topic-gap") m.history.mockResolvedValue([{ ...row, id: "other-message", metadata: { queryScope: row.metadata.queryScope } }, row]);
  if (kind === "expired") ctx.taskState.referenceReportReadContext.createdAt = new Date(Date.now() - 25 * 3600_000).toISOString();
  if (kind === "different-query") row.metadata.referenceReportReadContext.query.thicknessMm = 40;
  expect(await loadReferenceSchemeSource(ctx)).toBeUndefined();
});
