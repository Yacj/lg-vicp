import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { getCurrentUser } from "../../shared/current-user.js";
import { ok } from "../../shared/response.js";
import {
  WORKBENCH_INSIGHTS_RESPONSE,
  WORKBENCH_OVERVIEW_RESPONSE,
  workbenchInsightsQuerySchema
} from "./workbench.schemas.js";
import { getWorkbenchInsights, getWorkbenchOverview } from "./workbench.service.js";

const WORKBENCH_TAG = "B端 / 工作台";

/**
 * B 端工作台（首页）聚合接口。
 *
 * 与其它平台接口不同：这里**不做整请求权限拦截**。工作台是跨模块聚合视图，
 * 缺某个模块权限时应只隐藏对应区块，而不是让整页 403；因此各分区由 service
 * 按权限码返回 null，前端不渲染 null 区块。
 */
export async function workbenchRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();

  route.get("/overview", {
    preHandler: [app.authenticate],
    schema: {
      tags: [WORKBENCH_TAG],
      summary: "工作台首屏聚合：AI 对话 / 项目 / Token / 报告四项指标 + 统一动态时间轴",
      response: { 200: WORKBENCH_OVERVIEW_RESPONSE }
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await getWorkbenchOverview(app, user));
  });

  route.get("/insights", {
    preHandler: [app.authenticate],
    schema: {
      tags: [WORKBENCH_TAG],
      summary: "工作台洞察：AI 使用趋势 / 知识检索热度 / 热工计算分布",
      querystring: workbenchInsightsQuerySchema,
      response: { 200: WORKBENCH_INSIGHTS_RESPONSE }
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const days = request.query.days === 7 ? 7 : 30;
    return ok(request, await getWorkbenchInsights(app, user, days));
  });
}
