import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { getCurrentUser } from "../../shared/current-user.js";
import { ForbiddenError } from "../../shared/errors.js";
import { getPagination, paginationQuerySchema } from "../../shared/pagination.js";
import { ok } from "../../shared/response.js";
import { USAGE_DAY_OPTIONS, getAiUsageRecords, getAiUsageSummary, type UsageDays } from "./ai-usage.service.js";

const usageDaysSchema = z.coerce.number().int().refine(
  (value): value is UsageDays => (USAGE_DAY_OPTIONS as readonly number[]).includes(value),
  { message: "days 只支持 7、30、90 或 0（全部）" }
).default(30);

const summaryQuerySchema = z.object({ days: usageDaysSchema });
const recordsQuerySchema = paginationQuerySchema.extend({ days: usageDaysSchema });

function requireUsageReader(request: Parameters<typeof getCurrentUser>[0]) {
  const user = getCurrentUser(request);
  if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes("system:ai:conversation:list")) {
    throw new ForbiddenError("当前账号没有 AI 会话运营权限");
  }
  return user;
}

export async function aiUsageRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();

  route.get("/usage/summary", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["B端 / 平台 / AI运营"],
      summary: "AI Token 用量汇总",
      querystring: summaryQuerySchema
    }
  }, async (request) => {
    const user = requireUsageReader(request);
    return ok(request, await getAiUsageSummary(app, user, request.query.days));
  });

  route.get("/usage/records", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["B端 / 平台 / AI运营"],
      summary: "AI Token 用量明细",
      querystring: recordsQuerySchema
    }
  }, async (request) => {
    const user = requireUsageReader(request);
    const { skip, take } = getPagination(request.query.page, request.query.pageSize);
    const page = await getAiUsageRecords(app, user, request.query.days, skip, take);
    return ok(request, {
      ...page,
      page: request.query.page,
      pageSize: request.query.pageSize
    });
  });
}
