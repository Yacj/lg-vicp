import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { CONSTRUCTION_PERMISSIONS } from "../../shared/construction-permissions.js";
import { ForbiddenError } from "../../shared/errors.js";
import { ok } from "../../shared/response.js";
import {
  thicknessRuleCreateSchema,
  thicknessRuleListQuerySchema,
  thicknessRuleParamsSchema,
  thicknessRuleSystemParamsSchema,
  thicknessRuleUpdateSchema
} from "./thickness-rule.schemas.js";
import {
  createThicknessRule,
  deleteThicknessRule,
  listThicknessRules,
  publishThicknessRule,
  updateThicknessRule
} from "./thickness-rule.service.js";

const TAG = "B端 / 平台 / 体系最低厚度";

function requirePermission(request: Parameters<typeof getCurrentUser>[0], permissionCode: string) {
  const user = getCurrentUser(request);
  if (user.role !== "SUPER_ADMIN" && !(user.permissionCodes ?? []).includes(permissionCode)) {
    throw new ForbiddenError("当前账号没有体系最低厚度维护权限");
  }
  return user;
}

export async function thicknessRuleRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preAdmin = [app.authenticate, requireClient(AUTH_CLIENTS.B_ADMIN)];

  route.get("/", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "体系最低厚度规则列表", querystring: thicknessRuleListQuerySchema }
  }, async request => {
    requirePermission(request, CONSTRUCTION_PERMISSIONS.LIST);
    return ok(request, await listThicknessRules(app, request.query));
  });

  route.post("/systems/:systemId/thickness-rules", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG], summary: "为体系新增最低厚度规则（草稿）",
      params: thicknessRuleSystemParamsSchema,
      body: thicknessRuleCreateSchema
    }
  }, async request => {
    const actor = requirePermission(request, CONSTRUCTION_PERMISSIONS.CREATE);
    return ok(request, await createThicknessRule(app, request, actor, request.params.systemId, request.body));
  });

  route.patch("/thickness-rules/:id", {
    preHandler: preAdmin,
    schema: {
      tags: [TAG], summary: "修改草稿厚度规则",
      params: thicknessRuleParamsSchema,
      body: thicknessRuleUpdateSchema
    }
  }, async request => {
    const actor = requirePermission(request, CONSTRUCTION_PERMISSIONS.UPDATE);
    return ok(request, await updateThicknessRule(app, request, actor, request.params.id, request.body));
  });

  route.post("/thickness-rules/:id/publish", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "发布厚度规则（C 端与推荐器只读已发布）", params: thicknessRuleParamsSchema }
  }, async request => {
    const actor = requirePermission(request, CONSTRUCTION_PERMISSIONS.PUBLISH);
    return ok(request, await publishThicknessRule(app, request, actor, request.params.id));
  });

  route.delete("/thickness-rules/:id", {
    preHandler: preAdmin,
    schema: { tags: [TAG], summary: "删除草稿厚度规则", params: thicknessRuleParamsSchema }
  }, async request => {
    const actor = requirePermission(request, CONSTRUCTION_PERMISSIONS.DELETE);
    return ok(request, await deleteThicknessRule(app, request, actor, request.params.id));
  });
}
