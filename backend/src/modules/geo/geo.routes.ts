import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ForbiddenError } from "../../shared/errors.js";
import { GEO_PERMISSIONS } from "../../shared/geo-permissions.js";
import { ok } from "../../shared/response.js";
import {
  geoClimateZoneBodySchema,
  geoClimateZoneListQuerySchema,
  geoRegionCreateBodySchema,
  geoRegionListQuerySchema,
  geoRegionParamsSchema,
  geoRegionUpdateBodySchema,
  geoReviewActionSchema,
  geoStandardTextBodySchema
} from "./geo.schemas.js";
import {
  createRegion,
  deleteRegion,
  getRegionDetail,
  listClimateZones,
  listOrphanCodes,
  listRegions,
  transitionRegion,
  updateRegion,
  upsertClimateZone,
  upsertRegionStandardText
} from "./geo.service.js";

const TAG = "B端 / 平台 / 地区与标准";

function requirePermission(request: Parameters<typeof getCurrentUser>[0], permissionCode: string) {
  const user = getCurrentUser(request);
  if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes(permissionCode)) {
    throw new ForbiddenError("当前账号没有地区主数据权限");
  }
  return user;
}

export async function geoRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preAdmin = [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN)];

  route.get("/regions", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "地区列表（按省份/气候区/状态筛选）", querystring: geoRegionListQuerySchema }
  }, async (request) => {
    requirePermission(request, GEO_PERMISSIONS.REGION_LIST);
    return ok(request, await listRegions(app.db, request.query));
  });

  route.get("/regions/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "地区详情（含节能标准文本）", params: geoRegionParamsSchema }
  }, async (request) => {
    requirePermission(request, GEO_PERMISSIONS.REGION_LIST);
    return ok(request, await getRegionDetail(app.db, request.params.id));
  });

  route.post("/regions", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "新增地区（草稿）", body: geoRegionCreateBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, GEO_PERMISSIONS.REGION_CREATE);
    return ok(request, { message: "地区已创建为草稿", region: await createRegion(app.db, request, actor, request.body) });
  });

  route.patch("/regions/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "修改地区（已发布不可直接改）", params: geoRegionParamsSchema, body: geoRegionUpdateBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, GEO_PERMISSIONS.REGION_UPDATE);
    return ok(request, { message: "地区已更新", region: await updateRegion(app.db, request, actor, request.params.id, request.body) });
  });

  route.delete("/regions/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "删除草稿地区", params: geoRegionParamsSchema }
  }, async (request) => {
    const actor = requirePermission(request, GEO_PERMISSIONS.REGION_DELETE);
    return ok(request, { message: "地区已删除", ...(await deleteRegion(app.db, request, actor, request.params.id)) });
  });

  route.post("/regions/:id/review", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "地区审核流转（提交/通过/驳回/发布/停用）", params: geoRegionParamsSchema, body: geoReviewActionSchema }
  }, async (request) => {
    // 提交与驳回属于审核权限，发布单独授权：普通运营不能自己发布
    const user = getCurrentUser(request);
    const required = request.body.action === "PUBLISH" ? GEO_PERMISSIONS.REGION_PUBLISH : GEO_PERMISSIONS.REGION_APPROVE;
    if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes(required)) {
      throw new ForbiddenError(request.body.action === "PUBLISH" ? "当前账号没有发布地区的权限" : "当前账号没有地区审核权限");
    }
    return ok(request, { message: "地区状态已更新", region: await transitionRegion(app.db, request, user, request.params.id, request.body) });
  });

  route.put("/regions/:id/standard-texts", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG],
      summary: "维护城市节能标准文本（居住/公共各一条）",
      params: geoRegionParamsSchema,
      body: geoStandardTextBodySchema
    }
  }, async (request) => {
    const actor = requirePermission(request, GEO_PERMISSIONS.REGION_UPDATE);
    return ok(request, {
      message: "标准文本已保存",
      standardText: await upsertRegionStandardText(app.db, request, actor, request.params.id, request.body)
    });
  });

  route.get("/climate-zones", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "气候区列表", querystring: geoClimateZoneListQuerySchema }
  }, async (request) => {
    requirePermission(request, GEO_PERMISSIONS.CLIMATE_ZONE_LIST);
    return ok(request, await listClimateZones(app.db, request.query));
  });

  route.post("/climate-zones", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "新增或更新气候区", body: geoClimateZoneBodySchema }
  }, async (request) => {
    const actor = requirePermission(request, GEO_PERMISSIONS.CLIMATE_ZONE_UPDATE);
    return ok(request, { message: "气候区已保存", zone: await upsertClimateZone(app.db, request, actor, request.body) });
  });

  route.get("/orphan-codes", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "地区编码待治理清单（只读，不提供批量改写）" }
  }, async (request) => {
    requirePermission(request, GEO_PERMISSIONS.REGION_LIST);
    return ok(request, await listOrphanCodes(app.db));
  });
}
