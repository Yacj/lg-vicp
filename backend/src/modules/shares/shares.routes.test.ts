import "dotenv/config";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { beforeEach, expect, it, vi } from "vitest";
import { reportMemoryDb } from "../../../tests/helpers/report-memory-db.js";
import { files, projects, reportArtifacts, reports, shareLinks } from "../../db/schema.js";
import { errorHandlerPlugin } from "../../plugins/error-handler.js";
import { publicShareRoutes, shareRoutes } from "./shares.routes.js";

const audit = vi.hoisted(() => vi.fn());
vi.mock("../audit-logs/audit-log.service.js", () => ({ writeAuditLog: audit }));

const reportId = "00000000-0000-4000-8000-000000000201";
let db: any, storage: any;

beforeEach(() => {
  vi.clearAllMocks();
  db = reportMemoryDb();
  db.rows(reports).push({ id: reportId, projectId: null, createdById: "owner", reportType: "ai_conversation",
    status: "READY", publishedAt: null, deletedAt: null, contentJson: null, templateVersion: "v1" });
  db.rows(files).push({ id: "pdf-file", status: "READY", deletedAt: null, objectKey: "isolated/report.pdf", originalName: "报告.pdf" });
  db.rows(reportArtifacts).push({ id: "artifact-1", reportId, type: "PDF", fileId: "pdf-file" });
  storage = { createDownloadUrl: vi.fn(async () => "signed-download"), createPreviewUrl: vi.fn(async () => "signed-preview") };
});

async function appFor(user: any = { id: "owner", clientType: "C_APP", role: "NORMAL_USER" }) {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("db", db);
  app.decorate("storage", storage);
  app.decorate("authenticate", async (request: any) => { request.currentUser = user; });
  await app.register(shareRoutes, { prefix: "/api/v1" });
  await app.register(publicShareRoutes, { prefix: "/api/v1/public" });
  return app;
}

function createPdfShare(app: any, title = "方案 PDF") {
  return app.inject({ method: "POST", url: "/api/v1/shares",
    payload: { targetType: "REPORT_ARTIFACT", reportId, artifactType: "PDF", title } });
}

it("未关联项目的独立报告，创建者可分享 PDF 文件且不落项目归属", async () => {
  const app = await appFor();
  try {
    const response = await createPdfShare(app);
    const body = response.json();
    expect(body).toMatchObject({ success: true, data: { share: { projectId: null, targetType: "REPORT_ARTIFACT", targetId: "artifact-1", title: "方案 PDF" } } });
    expect(body.data.share.token).toEqual(expect.any(String));
    expect(body.data.url).toBe(`/api/v1/public/shares/${body.data.share.token}`);
    expect(body.data.share.snapshotJson).toEqual({ type: "REPORT_ARTIFACT", reportId, artifactId: "artifact-1", artifactType: "PDF" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "share.link_created", projectId: undefined }));
  } finally { await app.close(); }
});

it("已关联项目时项目创建人（非报告创建者）仍可分享，无关用户一律 404", async () => {
  db.rows(reports)[0].projectId = "project-1";
  db.rows(projects).push({ id: "project-1", createdById: "manager", visibility: "PRIVATE", deletedAt: null });
  const manager = await appFor({ id: "manager", clientType: "C_APP", role: "NORMAL_USER" });
  const stranger = await appFor({ id: "stranger", clientType: "C_APP", role: "NORMAL_USER" });
  try {
    const allowed = (await createPdfShare(manager)).json();
    expect(allowed).toMatchObject({ success: true, data: { share: { projectId: "project-1" } } });
    const denied = (await createPdfShare(stranger)).json();
    expect(denied).toMatchObject({ success: false, error: { code: 404, message: "报告文件不存在或无权分享" } });
  } finally { await manager.close(); await stranger.close(); }
});

it("项目已删除时只剩报告创建者可分享，不把分享挂到已删项目上", async () => {
  db.rows(reports)[0].projectId = "deleted-project";
  db.rows(projects).push({ id: "deleted-project", createdById: "manager", visibility: "PRIVATE", deletedAt: new Date() });
  const owner = await appFor();
  const manager = await appFor({ id: "manager", clientType: "C_APP", role: "NORMAL_USER" });
  try {
    expect((await createPdfShare(owner)).json()).toMatchObject({ success: true, data: { share: { projectId: null } } });
    expect((await createPdfShare(manager)).json()).toMatchObject({ success: false, error: { code: 404 } });
  } finally { await owner.close(); await manager.close(); }
});

it("报告未生成完成或产物不存在时不签发分享", async () => {
  db.rows(reports)[0].status = "GENERATING";
  const generating = await appFor();
  try {
    expect((await createPdfShare(generating)).json())
      .toMatchObject({ success: false, error: { code: 403, message: "报告尚未生成完成，不能分享" } });
  } finally { await generating.close(); }

  db.rows(reports)[0].status = "READY";
  db.rows(reportArtifacts).length = 0;
  const missing = await appFor();
  try {
    expect((await createPdfShare(missing)).json())
      .toMatchObject({ success: false, error: { code: 404, message: "报告文件不存在或无权分享" } });
  } finally { await missing.close(); }
});

it("匿名访问报告文件分享只拿到文件名与新签下载地址", async () => {
  const app = await appFor();
  try {
    const token = (await createPdfShare(app)).json().data.share.token as string;
    // 内存库不套用列默认值，这里补上 enabled/viewCount 的真实默认。
    Object.assign(db.rows(shareLinks)[0], { enabled: true, viewCount: 0 });
    const body = (await app.inject(`/api/v1/public/shares/${token}`)).json();
    expect(body).toMatchObject({
      success: true,
      data: { targetType: "REPORT_ARTIFACT", payload: { fileName: "报告.pdf", artifactType: "PDF", downloadUrl: "signed-download" } }
    });
    expect(body.data.payload).not.toHaveProperty("contentJson");
    expect(storage.createDownloadUrl).toHaveBeenCalledWith("isolated/report.pdf", "报告.pdf", expect.any(Number));
  } finally { await app.close(); }
});
