import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { AUTH_CLIENTS } from "../../shared/constants.js";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ok } from "../../shared/response.js";
import { AppError } from "../../shared/errors.js";
import { listClientSystemConstructions } from "./client-thermal-read.service.js";
import { estimateThermalByTiers } from "./client-thermal-estimate.service.js";
import { computeClientThermal } from "./client-thermal-compute.service.js";

/**
 * C 端「传热系数计算」的数据源：体系 → 构造 → 产品规格 / 参考档位。
 * 计算本身仍走 /ai/thermal/calc（同一套确定性引擎），这里只负责把可选项喂给页面。
 * 只返回已发布且生效中的构造与规格，未审核内容不会出现在客户面前。
 */
export async function clientThermalRoutes(app: FastifyInstance) {
  const route = app.withTypeProvider<ZodTypeProvider>();
  const preClient = [app.authenticate, requireClient(AUTH_CLIENTS.C_APP, AUTH_CLIENTS.PC_AI)];

  route.get("/systems/:systemId/constructions", {
    preHandler: preClient,
    schema: {
      tags: ["C端 / 热工计算"],
      summary: "某体系下可算的构造、产品规格与参考档位（仅已发布）",
      params: z.object({ systemId: z.uuid("体系 ID 格式不正确") })
    }
  }, async (request) => {
    getCurrentUser(request);
    return ok(request, await listClientSystemConstructions(app.db, request.params.systemId));
  });

  /**
   * 任意厚度换传热系数：按图集档位拟合（不是逐层热工计算，页面上要写清楚）。
   * 逐层计算依赖 B 端构造层与产品选项，目前主数据未配齐，先用档位换算顶上。
   */
  /**
   * 逐层热工计算：与客户《VICP热工计算表格公式》同一套公式（R=δ/(λ·α)、R₀=0.11+ΣR+0.04、K=1/R₀）。
   * 厚度不填时只回「要填哪几层」，让页面先把输入框摆出来。
   */
  route.post("/compute", {
    preHandler: preClient,
    schema: {
      tags: ["C端 / 热工计算"],
      summary: "按图集确认构造层逐层算传热系数（可多子层）",
      body: z.object({
        schemeId: z.uuid("构造 ID 格式不正确"),
        thicknessMm: z.number().positive("厚度要大于 0").max(300, "厚度超过 300mm，明显不合理").optional(),
        thicknesses: z.array(z.number().positive("厚度要大于 0").max(300, "厚度超过 300mm，明显不合理")).max(6).optional()
      })
    }
  }, async (request) => {
    getCurrentUser(request);
    const result = await computeClientThermal(app.db, request.body);
    if (!result.ok) throw new AppError(result.code, result.message, 400);
    return ok(request, result);
  });

  route.post("/estimate", {
    preHandler: preClient,
    schema: {
      tags: ["C端 / 热工计算"],
      summary: "按图集档位换算任意厚度的传热系数",
      body: z.object({
        schemeId: z.uuid("构造 ID 格式不正确"),
        thicknessMm: z.number().positive("厚度要大于 0").max(300, "厚度超过 300mm，明显不合理"),
        calculationMode: z.enum(["EQUIVALENT", "LAYERED"]).optional()
      })
    }
  }, async (request) => {
    getCurrentUser(request);
    const result = await estimateThermalByTiers(app.db, request.body);
    if (!result.ok) throw new AppError(result.code, result.message, 400);
    return ok(request, result);
  });
}
