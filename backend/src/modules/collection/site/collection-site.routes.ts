import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AUTH_CLIENTS } from "../../../shared/constants.js";
import { requireClient } from "../../../shared/client-guard.js";
import { getCurrentUser } from "../../../shared/current-user.js";
import { ForbiddenError } from "../../../shared/errors.js";
import { ok } from "../../../shared/response.js";
import { searchCollectedRecords } from "./collection-search.service.js";
import { getSiteOverviewStats } from "./collection-site.stats.js";
import {
  cancelSiteRun,
  createSiteTask,
  deleteSiteRecords,
  deleteSiteTask,
  reviewSiteRecords,
  runEnabledSiteTasks,
  getSiteRecord,
  getSiteTask,
  getSiteTaskStats,
  listSiteRecords,
  listSiteTasks,
  retrySiteRun,
  startSiteRun,
  updateSiteAiSettings,
  updateSiteTask,
  type SiteCollectionDeps
} from "./collection-site.service.js";
import {
  batchDeleteSiteRecordsBodySchema,
  batchReviewSiteRecordsBodySchema,
  createSiteTaskBodySchema,
  reviewSiteRecordBodySchema,
  searchCollectedRecordsQuerySchema,
  siteRecordListQuerySchema,
  siteRecordParamsSchema,
  siteRunParamsSchema,
  siteOverviewStatsQuerySchema,
  siteStatsQuerySchema,
  siteTaskListQuerySchema,
  siteTaskParamsSchema,
  updateSiteAiSettingsBodySchema,
  updateSiteTaskBodySchema
} from "./collection-site.schemas.js";

function deps(app: FastifyInstance): SiteCollectionDeps {
  return { db: app.db, queues: app.queues };
}

function requirePermission(request: Parameters<typeof getCurrentUser>[0], permissionCode: string) {
  const user = getCurrentUser(request);
  if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes(permissionCode)) {
    throw new ForbiddenError("当前账号没有采集管理权限");
  }
  return user;
}

const TAG = "B端 / 平台 / 网站采集";

/**
 * 网站采集 MVP：名称 + 授权 URL + 受控 Markdown Skill → 手动执行 → 运行进度 → 采集记录。
 * 采集结果始终是未审核外部来源，不自动写 Knowledge/Standard/Thermal。
 */
export async function collectionSiteRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preAdmin = [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN)];

  route.get("/site/tasks", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "网站采集任务列表（含最近运行状态与统计）",
      querystring: siteTaskListQuerySchema
    }
  }, async (request) => {
    const user = requirePermission(request, "system:collection:list");
    return ok(request, await listSiteTasks(deps(app), user, request.query));
  });

  route.post("/site/tasks", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "新建网站采集任务（Skill 为受控 Markdown 文本，不执行）",
      body: createSiteTaskBodySchema
    }
  }, async (request) => {
    const user = requirePermission(request, "system:collection:auto:create");
    return ok(request, await createSiteTask(deps(app), request, user, request.body));
  });

  route.get("/site/tasks/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "网站采集任务详情（最近运行、历史运行、统计）",
      params: siteTaskParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await getSiteTask(deps(app), user, request.params.id));
  });

  route.get("/site/stats/overview", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "采集看板：按日/月/年 × 数据源统计采集条数与成功失败",
      querystring: siteOverviewStatsQuerySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await getSiteOverviewStats(deps(app), user, request.query));
  });

  route.get("/site/tasks/:id/stats", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "单任务看板：运行统计、近 N 天成功/失败趋势、关键词分布",
      params: siteTaskParamsSchema,
      querystring: siteStatsQuerySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const codes = user.permissionCodes ?? [];
    if (user.role !== "SUPER_ADMIN" && !["system:collection:list", "system:collection:task:view", "system:collection:dashboard"].some((code) => codes.includes(code))) {
      throw new ForbiddenError("当前账号没有采集统计查看权限");
    }
    return ok(request, await getSiteTaskStats(deps(app), user, request.params.id, request.query.days));
  });

  route.put("/site/tasks/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "修改网站采集任务",
      params: siteTaskParamsSchema,
      body: updateSiteTaskBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await updateSiteTask(deps(app), request, user, request.params.id, request.body));
  });

  route.post("/site/tasks/:id/run", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "立即执行一次网站采集（排队后由 Worker 执行）",
      params: siteTaskParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await startSiteRun(deps(app), request, user, request.params.id));
  });

  route.put("/site/tasks/:id/ai-settings", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "配置是否允许 AI 查询及可见范围（默认关闭）",
      params: siteTaskParamsSchema,
      body: updateSiteAiSettingsBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await updateSiteAiSettings(deps(app), request, user, request.params.id, request.body));
  });

  route.post("/site/runs/:runId/cancel", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "取消运行中的采集",
      params: siteRunParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await cancelSiteRun(deps(app), request, user, request.params.runId));
  });

  route.post("/site/runs/:runId/retry", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "失败/取消后重试（创建新的运行，不改写原运行）",
      params: siteRunParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await retrySiteRun(deps(app), request, user, request.params.runId));
  });

  route.get("/site/records", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "采集记录列表（可按任务/运行/关键词/状态/日期筛选）",
      querystring: siteRecordListQuerySchema
    }
  }, async (request) => {
    const user = requirePermission(request, "system:collection:record:list");
    return ok(request, await listSiteRecords(deps(app), user, request.query));
  });

  route.get("/site/records/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "采集记录详情（含正文预览与失败原因）",
      params: siteRecordParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await getSiteRecord(deps(app), user, request.params.id));
  });

  // 批量路径与 /site/records/:id/review 段数不同，不会互相吞；保持静态路径在前更直观
  route.post("/site/records/batch-review", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "批量审核采集记录（通过 / 驳回，最多 200 条）",
      body: batchReviewSiteRecordsBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await reviewSiteRecords(
      deps(app), request, user, request.body.ids, request.body.status
    ));
  });

  route.post("/site/records/batch-delete", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "批量删除采集记录（最多 200 条，只删记录不动数据源）",
      body: batchDeleteSiteRecordsBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await deleteSiteRecords(deps(app), request, user, request.body.ids));
  });

  route.post("/site/records/:id/review", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "审核单条采集记录（通过 / 驳回）",
      params: siteRecordParamsSchema,
      body: reviewSiteRecordBodySchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await reviewSiteRecords(
      deps(app), request, user, [request.params.id], request.body.status
    ));
  });

  route.delete("/site/records/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "删除单条采集记录",
      params: siteRecordParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await deleteSiteRecords(deps(app), request, user, [request.params.id]));
  });

  route.delete("/site/tasks/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "删除数据源（连带删除其采集记录、运行与任务，不可恢复）",
      params: siteTaskParamsSchema
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await deleteSiteTask(deps(app), request, user, request.params.id));
  });

  route.post("/site/tasks/run-enabled", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "一键采集：对全部启用的数据源各触发一次运行"
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await runEnabledSiteTasks(deps(app), request, user));
  });

  route.post("/site/search", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "只读检索采集记录（与 AI Tool 同一 Service，合同自测用）",
      body: searchCollectedRecordsQuerySchema
    }
  }, async (request) => {
    const user = requirePermission(request, "system:collection:record:list");
    return ok(request, await searchCollectedRecords({ db: app.db }, user, request.body));
  });
}
