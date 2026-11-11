import "dotenv/config";
import { beforeEach, expect, it, vi } from "vitest";
import { reportMemoryDb } from "../../../tests/helpers/report-memory-db.js";
import { aiConversations, reports, reportSnapshots, asyncTasks, solutionStates, solutionSnapshots, users, projects } from "../../db/schema.js";
const m = vi.hoisted(() => ({ source: vi.fn(), access: vi.fn(), audit: vi.fn(), history: vi.fn() }));
vi.mock("./reference-fact-history.js", () => ({ readReferenceFactHistory: m.history }));
vi.mock("./reference-scheme-source.service.js", () => ({ loadReferenceSchemeSource: m.source }));
vi.mock("./solution-state.service.js", () => ({ assertSolutionAccess: m.access }));
vi.mock("../audit-logs/audit-log.service.js", () => ({ writeAuditLog: m.audit }));
import { generateReferenceSchemeReport, preferCurrentReadingReport } from "./reference-scheme-report.service.js";
import { createReport } from "../reports/report-generation.service.js";
import { hasReportAuthorization, hasReferenceReportAuthorization } from "./report-authorization.js";
let ctx: any, db: ReturnType<typeof reportMemoryDb>;
beforeEach(() => {
  vi.clearAllMocks(); db = reportMemoryDb();
  db.rows(aiConversations).push({ id: "conversation", projectId: null });
  db.rows(users).push({ id: "user", name: "测试用户", displayName: "测试用户" });
  ctx = { app: { db, queues: { reportGeneration: { add: vi.fn(async () => ({ id: "job" })) } } },
    request: {}, user: { id: "user", clientType: "C_APP" }, conversation: { id: "conversation", projectId: null },
    reportAuthorization: { userId: "user", conversationId: "conversation" }, onEvent: vi.fn() };
  m.access.mockResolvedValue({ id: "conversation", projectId: null });
  m.source.mockResolvedValue({ sourceMessageId: "actual-source", sections: [{ heading: "原表资料", paragraphs: ["原值保留"],
    table: { headers: ["厚度 mm"], rows: [["190"]] } }], issues: ["原表厚度有疑点，请核对"], provenance: { revision: "current" } });
});
it("有疑点也可创建参考PDF任务，冻结原值和来源，不创建正式方案/确认快照", async () => {
  const result = await generateReferenceSchemeReport(ctx);
  expect(result.ok).toBe(true); expect(db.rows(reports)).toHaveLength(1); expect(db.rows(asyncTasks)).toHaveLength(1);
  expect(db.rows(reportSnapshots)[0].dataJson).toMatchObject({ outputPolicy: "REFERENCE_SCHEME_V1", sourceMessageId: "actual-source", issues: ["原表厚度有疑点，请核对"] });
  expect(db.rows(reportSnapshots)[0].dataJson.sections[0].table.rows).toEqual([["190"]]);
  expect(db.rows(solutionStates)).toHaveLength(0); expect(db.rows(solutionSnapshots)).toHaveLength(0);
  expect(ctx.onEvent).toHaveBeenCalledWith("report_queued", expect.objectContaining({ reportType: "reference_scheme", referenceOnly: true }));
  expect(m.audit).toHaveBeenCalledOnce();
});
it("仅旧状态、转述或其他会话的授权不能创建参考报告", async () => {
  for (const reportAuthorization of [undefined, { userId: "other", conversationId: "conversation" }, { userId: "user", conversationId: "other" }]) {
    expect(await generateReferenceSchemeReport({ ...ctx, reportAuthorization })).toMatchObject({ ok: false, code: "REPORT_AUTHORIZATION_REQUIRED" });
  }
  expect(m.source).not.toHaveBeenCalled(); expect(db.rows(reports)).toHaveLength(0);
});
it("来源不唯一、旧Revision或撤回时零写入，不使用模型提供的正文", async () => {
  m.source.mockResolvedValue(undefined);
  expect(await generateReferenceSchemeReport(ctx)).toMatchObject({ ok: false, code: "REFERENCE_REPORT_SOURCE_REQUIRED" });
  expect(db.rows(reports)).toHaveLength(0); expect(ctx.app.queues.reportGeneration.add).not.toHaveBeenCalled();
});
it("同一资料重复请求复用报告；原值或来源变化生成新的冻结文件，不改写旧报告", async () => {
  await generateReferenceSchemeReport(ctx); const frozen = structuredClone(db.rows(reportSnapshots));
  await generateReferenceSchemeReport(ctx);
  expect(db.rows(reports)).toHaveLength(1); expect(ctx.app.queues.reportGeneration.add).toHaveBeenCalledOnce();
  m.source.mockResolvedValue({ ...(await m.source()), issues: ["新的来源核对事项"] });
  await generateReferenceSchemeReport(ctx);
  expect(db.rows(reports)).toHaveLength(2); expect(db.rows(reportSnapshots)[0]).toEqual(frozen[0]);
});
it("事务中再次验证会话访问；项目变化不能把资料跨项目出报告", async () => {
  m.access.mockResolvedValue({ id: "conversation", projectId: "other" });
  await expect(generateReferenceSchemeReport(ctx)).rejects.toThrow("会话项目已变化");
  expect(db.rows(reports)).toHaveLength(0); expect(db.rows(reportSnapshots)).toHaveLength(0);
});
it("项目仅可见不授予创建参考报告权限；项目创建者仍可正常生成", async () => {
  ctx.conversation.projectId = "project";
  m.access.mockResolvedValue({ id: "conversation", projectId: "project" });
  ctx.user.role = "NORMAL_USER";
  db.rows(projects).push({ id: "project", name: "项目", createdById: "other", visibility: "PUBLIC" });
  await expect(generateReferenceSchemeReport(ctx)).rejects.toThrow("无权生成报告");
  expect(db.rows(reports)).toHaveLength(0); expect(db.rows(reportSnapshots)).toHaveLength(0);
  db.rows(projects)[0].createdById = "user";
  expect((await generateReferenceSchemeReport(ctx)).ok).toBe(true);
});
it("通用报告API不能接受客户端伪造的参考资料或正式快照", async () => {
  await expect(createReport(ctx.app, ctx.request, ctx.user, { reportType: "reference_scheme", contentJson: { sourceMessageId: "fake", solutionSnapshotId: "fake" } }))
    .rejects.toThrow("已核验资料");
  expect(db.rows(reports)).toHaveLength(0);
});
it("已确认方案后另查产品，请求当前资料PDF不能套用旧正式Snapshot", async () => {
  ctx.reportAuthorization = undefined; ctx.conversation = { id: "conversation", userId: "user", projectId: null, clientApp: "c_app" };
  ctx.domainDecision = { semantic: { reference: { scope: "NONE" } } };
  m.history.mockResolvedValue([{ createdAt: new Date(), metadata: { queryScope: ctx.conversation } }]);
  const active = { confirmedSnapshotId: "existing", updatedAt: new Date(Date.now() - 60000) };
  expect(await preferCurrentReadingReport(ctx, active)).toBe(true);
  ctx.domainDecision.semantic.reference.scope = "CURRENT_CONFIRMED";
  expect(await preferCurrentReadingReport(ctx, active)).toBe(false);
  ctx.domainDecision.semantic.reference.scope = "NONE";
  ctx.reportAuthorization = { userId: "user", conversationId: "conversation" };
  expect(await preferCurrentReadingReport(ctx, active)).toBe(false);
});
it("独立整句复核仅授权参考PDF，较低资料指代置信度不能借此生成正式报告", async () => {
  ctx.reportAuthorization = undefined; ctx.userMessage = "把厚度对不上的资料整理成PDF";
  ctx.domainDecision = { intent: "REPORT_REQUEST", mutation: "REPORT", policyReason: "REFERENCE_REPORT_EXECUTION_REVIEWED",
    referenceReportAuthorization: { userId: "user", conversationId: "conversation", evidence: ctx.userMessage, purpose: "REFERENCE_SCHEME_ONLY" },
    semantic: { intent: "REPORT_REQUEST", requestedEffect: "REPORT_GENERATION", confidence: .86, unresolved: null, ambiguity: [],
      reportSource: { kind: "SOURCE_CONFLICT", evidence: "厚度对不上的资料" }, effectRequest: { direct: true, polarity: "AFFIRMATIVE", speechAct: "REQUEST", evidence: ctx.userMessage } } };
  expect(hasReferenceReportAuthorization(ctx)).toBe(true); expect(hasReportAuthorization(ctx)).toBe(false);
  expect((await generateReferenceSchemeReport(ctx)).ok).toBe(true);
  expect(db.rows(reports)[0].reportType).toBe("reference_scheme"); expect(db.rows(solutionSnapshots)).toHaveLength(0);
  for (const patch of [{ userId: "other" }, { conversationId: "other" }, { evidence: "旧消息" }, { purpose: "FORMAL" }])
    expect(hasReferenceReportAuthorization({ ...ctx, domainDecision: { ...ctx.domainDecision,
      referenceReportAuthorization: { ...ctx.domainDecision.referenceReportAuthorization, ...patch } } })).toBe(false);
  ctx.domainDecision.semantic.effectRequest.polarity = "NEGATED";
  expect(hasReferenceReportAuthorization(ctx)).toBe(false);
});
