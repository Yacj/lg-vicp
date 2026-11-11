import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ok } from "../../shared/response.js";
import { getClientProfileSummary, listClientAssignableDepartments, listClientSelectableDepartments, updateClientBusinessProfile } from "./client-profile.service.js";

const businessProfileBodySchema = z.object({
  businessIdentity: z.enum(["GENERAL", "DESIGNER"]),
  companyName: z.string().trim().max(160).nullable().optional()
});

export async function clientProfileRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();

  route.get("/profile/summary", {
    preHandler: [app.authenticate],
    schema: {
      tags: ["C端 / 个人中心"],
      summary: "获取当前用户个人中心统计"
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    const summary = await getClientProfileSummary({
      db: app.db,
      userId: user.id
    });

    return ok(request, summary);
  });

  route.patch("/profile/business", {
    preHandler: [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)],
    schema: { tags: ["C端 / 个人中心"], summary: "更新业务身份与单位（不改变权限）", body: businessProfileBodySchema }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, await updateClientBusinessProfile(app.db, user.id, request.body));
  });

  route.get("/me/departments", {
    preHandler: [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)],
    schema: {
      tags: ["C端 / 个人中心"],
      summary: "获取当前用户所属部门"
    }
  }, async (request) => {
    const user = getCurrentUser(request);
    return ok(request, {
      items: await listClientSelectableDepartments({ db: app.db, user })
    });
  });

  route.get("/departments/options", {
    preHandler: [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)],
    schema: {
      tags: ["C端 / 个人中心"],
      summary: "项目「按部门公开」的候选部门（全部部门，不要求本人属于该部门）"
    }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, {
      items: await listClientAssignableDepartments({ db: app.db })
    });
  });
}