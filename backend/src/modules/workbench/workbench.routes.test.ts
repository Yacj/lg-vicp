import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { beforeEach, expect, it, vi } from "vitest";
import { errorHandlerPlugin } from "../../plugins/error-handler.js";

const overviewMock = vi.hoisted(() => vi.fn());
const insightsMock = vi.hoisted(() => vi.fn());

vi.mock("./workbench.service.js", () => ({
  getWorkbenchOverview: overviewMock,
  getWorkbenchInsights: insightsMock
}));

const { workbenchRoutes } = await import("./workbench.routes.js");

function overviewPayload(overrides: Record<string, unknown> = {}) {
  return {
    generatedAt: new Date("2026-10-27T06:00:00.000Z"),
    scope: { mode: "SELF", label: "仅我的可见范围" },
    permissions: ["system:ai:conversation:list"],
    metrics: { ai: null, projects: null, reports: null },
    recent: { items: null },
    unavailable: [],
    ...overrides
  };
}

async function buildApp(user: Record<string, unknown> = { id: "u-1", role: "CHANNEL_USER" }) {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("authenticate", async (request: { currentUser?: unknown }) => {
    request.currentUser = user;
  });
  await app.register(workbenchRoutes, { prefix: "/api/v1/platform/workbench" });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
});

it("缺 AI 权限时 overview 仍返回 200，ai 指标为 null 而不是 403", async () => {
  overviewMock.mockResolvedValue(overviewPayload());
  const app = await buildApp();
  try {
    const response = await app.inject("/api/v1/platform/workbench/overview");
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.data.metrics.ai).toBeNull();
    expect(body.data.recent.items).toBeNull();
  }
  finally {
    await app.close();
  }
});

it("分区失败只体现在 unavailable，不影响其它字段", async () => {
  overviewMock.mockResolvedValue(overviewPayload({ unavailable: ["metrics.reports"] }));
  const app = await buildApp();
  try {
    const body = (await app.inject("/api/v1/platform/workbench/overview")).json();
    expect(body.data.unavailable).toEqual(["metrics.reports"]);
    expect(body.data.scope.mode).toBe("SELF");
  }
  finally {
    await app.close();
  }
});

it("动态时间轴原样下发后端翻译好的文案（不再出现原始编码）", async () => {
  overviewMock.mockResolvedValue(overviewPayload({
    metrics: {
      ai: { conversations: 12, conversations7d: 3, tokensInput: 1000, tokensOutput: 2000 },
      projects: { total: 5, public: 2, private: 2, department: 1 },
      reports: { total: 4, pendingReview: 1, failed: 0 }
    },
    recent: {
      items: [{
        id: "00000000-0000-4000-8000-000000000001",
        kind: "AUDIT",
        title: "执行热工计算",
        subtitle: "热工计算记录",
        actorName: "超级管理员",
        createdAt: new Date("2026-10-27T02:49:00.000Z"),
        route: null
      }]
    }
  }));
  const app = await buildApp();
  try {
    const body = (await app.inject("/api/v1/platform/workbench/overview")).json();
    expect(body.data.metrics.ai).toMatchObject({ conversations: 12, tokensInput: 1000 });
    expect(body.data.recent.items[0]).toMatchObject({
      kind: "AUDIT",
      title: "执行热工计算",
      subtitle: "热工计算记录"
    });
  }
  finally {
    await app.close();
  }
});

it("insights 按 days 透传，非法 days 走业务码 400", async () => {
  insightsMock.mockResolvedValue({
    days: 30,
    aiUsage: { items: [{ date: "2026-10-27", conversations: 1, answers: 2 }], totals: { conversations: 1, answers: 2 } },
    searchHeat: { total: 10, zeroResultRate: 0.2, top: [{ query: "岩棉", count: 3 }] },
    thermal: { total: 5, compliantRate: 0.8, byMode: [{ mode: "LAYERED", label: "逐层计算", count: 5 }] },
    unavailable: []
  });
  const app = await buildApp();
  try {
    const ok = (await app.inject("/api/v1/platform/workbench/insights?days=30")).json();
    expect(ok.data.aiUsage.items[0]).toMatchObject({ conversations: 1, answers: 2 });
    expect(insightsMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), 30);

    // 本项目约定：参数校验失败走 HTTP 200 + 业务码 400（见 error-handler.ts）
    const bad = await app.inject("/api/v1/platform/workbench/insights?days=15");
    expect(bad.statusCode).toBe(200);
    expect(bad.json()).toMatchObject({ success: false, error: { code: 400 } });
    expect(insightsMock).toHaveBeenCalledTimes(1);
  }
  finally {
    await app.close();
  }
});
