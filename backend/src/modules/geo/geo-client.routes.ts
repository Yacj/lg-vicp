import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ok } from "../../shared/response.js";
import {
  clientRegionSearchQuerySchema,
  clientStandardScopeQuerySchema,
  clientSystemListQuerySchema,
  geoRegionCodeParamsSchema
} from "./geo.schemas.js";
import { getStandardScope, listPublishedSystems, searchPublishedRegions } from "./geo.service.js";

/**
 * C 端只读主数据：城市检索、城市标准范围、可选体系。
 * 只返回已发布数据；未核验的标准只给名称与「UNVERIFIED」标记，绝不给限值数字。
 */
export async function geoClientRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preClient = [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)];

  route.get("/regions", {
    preHandler: preClient,
    schema: { tags: ["C端 / 主数据"], summary: "城市检索（仅已发布）", querystring: clientRegionSearchQuerySchema }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await searchPublishedRegions(app.db, request.query));
  });

  route.get("/regions/:code/standard-scope", {
    preHandler: preClient,
    schema: {
      tags: ["C端 / 主数据"],
      summary: "城市 × 建筑类型的标准文本与已核验 K 限值",
      params: geoRegionCodeParamsSchema,
      querystring: clientStandardScopeQuerySchema
    }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await getStandardScope(app.db, request.params.code, request.query.buildingType, request.query.applicationPart));
  });

  route.get("/systems", {
    preHandler: preClient,
    schema: { tags: ["C端 / 主数据"], summary: "可选保温体系（仅已发布）", querystring: clientSystemListQuerySchema }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await listPublishedSystems(app.db, request.query.applicationPart));
  });
}
