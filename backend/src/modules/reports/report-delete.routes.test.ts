import "dotenv/config";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { beforeEach, expect, it, vi } from "vitest";
import { reportMemoryDb } from "../../../tests/helpers/report-memory-db.js";
import { files, reportArtifacts, reports, shareLinks } from "../../db/schema.js";
import { errorHandlerPlugin } from "../../plugins/error-handler.js";
import { reportRoutes } from "./reports.routes.js";

const audit = vi.hoisted(() => vi.fn());
vi.mock("../audit-logs/audit-log.service.js", () => ({ writeAuditLog: audit }));

const reportId = "00000000-0000-4000-8000-000000000301";
let db: any, storage: any;

beforeEach(() => {
  vi.clearAllMocks();
  db = reportMemoryDb();
  db.rows(reports).push({ id: reportId, projectId: null, createdById: "owner", reportType: "ai_conversation",
    status: "READY", publishedAt: new Date("2026-10-01T00:00:00Z"), deletedAt: null, contentJson: null });
  db.rows(files).push({ id: "pdf-file", status: "READY", deletedAt: null, objectKey: "isolated/report.pdf", originalName: "报告.pdf" });
  storage = { createDownloadUrl: vi.fn(async () => "signed-download"), createPreviewUrl: vi.fn(async () => "signed-preview") };
});

async function appFor(user: any = { id: "owner", clientType: "C_APP", role: "NORMAL_USER" }) {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("db", db);
  app.decorate("storage", storage);
  app.decorate("queues", { reportGeneration: { add: vi.fn(async () => ({ id: "job" })) } });
  app.decorate("authenticate", async (request: any) => { request.currentUser = user; });
  await app.register(reportRoutes, { prefix: "/api/v1" });
  return app;
}

// 内存库只按 AND 解析谓词，带 artifactIds 的 IN 分支由 report-share-links.test.ts 的 SQL 合同覆盖。
it("删除报告同时清发布态并停用其分享链接，各自写审计", async () => {
  db.rows(shareLinks).push({ id: "share-1", token: "token-1", targetType: "REPORT", targetId: reportId,
    projectId: null, createdById: "owner", enabled: true });
  db.rows(shareLinks).push({ id: "share-2", token: "token-2", targetType: "REPORT", targetId: "other-report",
    projectId: null, createdById: "owner", enabled: true });
  const app = await appFor();
  try {
    expect((await app.inject({ method: "DELETE", url: `/api/v1/reports/${reportId}` })).json().success).toBe(true);
    expect(db.rows(reports)[0].deletedAt).toBeInstanceOf(Date);
    expect(db.rows(reports)[0].publishedAt).toBeNull();
    expect(db.rows(shareLinks)[0].enabled).toBe(false);
    expect(db.rows(shareLinks)[1].enabled).toBe(true);
    expect(audit.mock.calls.map((call) => call[0].action)).toEqual(["share.link_disabled", "report.deleted"]);
  } finally { await app.close(); }
});

it("有产物时删除照常完成，已停用的链接不重复审计", async () => {
  db.rows(reportArtifacts).push({ id: "artifact-1", reportId, type: "PDF", fileId: "pdf-file" });
  db.rows(shareLinks).push({ id: "share-1", token: "token-1", targetType: "REPORT", targetId: reportId,
    projectId: null, createdById: "owner", enabled: false });
  const app = await appFor();
  try {
    expect((await app.inject({ method: "DELETE", url: `/api/v1/reports/${reportId}` })).json().success).toBe(true);
    expect(db.rows(reports)[0].deletedAt).toBeInstanceOf(Date);
    expect(audit.mock.calls.map((call) => call[0].action)).toEqual(["report.deleted"]);
  } finally { await app.close(); }
});

it("无权删除返回 404，报告与分享链接保持原样", async () => {
  db.rows(shareLinks).push({ id: "share-1", token: "token-1", targetType: "REPORT", targetId: reportId,
    projectId: null, createdById: "owner", enabled: true });
  const app = await appFor({ id: "stranger", clientType: "C_APP", role: "NORMAL_USER" });
  try {
    expect((await app.inject({ method: "DELETE", url: `/api/v1/reports/${reportId}` })).json())
      .toMatchObject({ success: false, error: { code: 404, message: "报告不存在或无权删除" } });
    expect(db.rows(reports)[0].deletedAt).toBeNull();
    expect(db.rows(shareLinks)[0].enabled).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  } finally { await app.close(); }
});
