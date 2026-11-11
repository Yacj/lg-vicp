import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireClient } from "../../shared/client-guard.js";
import { getCurrentUser } from "../../shared/current-user.js";
import { ok } from "../../shared/response.js";
import { assertSolutionAccess } from "../ai/solution-state.service.js";
import { confirmSelectionReport } from "./selection-confirm.service.js";
import { applySelectionTaskPatch, getSelectionTask, setActivePart, startSelectionTask } from "./selection-task.service.js";
import { selectionActivePartBodySchema, selectionTaskParamsSchema, selectionTaskPatchBodySchema } from "./selection-task.schemas.js";

/**
 * 选型任务（五步流程的条件载体）。
 * 与 /conversations/:id/solution 并存：任务管「条件与进度」，方案管「候选与确认」，两者不互相复制状态。
 */
export async function selectionTaskRoutes(app: FastifyInstance) {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const base = "/conversations/:conversationId/selection-task";
  const guards = [app.authenticate, requireClient("C_APP", "PC_AI")];
  const tags = ["共用 / 选型任务"];
  const context = async (request: import("fastify").FastifyRequest, conversationId: string) => {
    const user = getCurrentUser(request);
    const conversation = await assertSolutionAccess(app.db, user, conversationId);
    return { app, request, user, conversation };
  };

  api.get(base, {
    preHandler: guards,
    schema: { tags, summary: "读取当前选型任务（含五步进度与缺失项）", params: selectionTaskParamsSchema }
  }, async request => {
    return ok(request, await getSelectionTask(await context(request, request.params.conversationId)));
  });

  api.post(base, {
    preHandler: guards,
    schema: { tags, summary: "开始或恢复选型任务（幂等）", params: selectionTaskParamsSchema }
  }, async request => {
    return ok(request, await startSelectionTask(await context(request, request.params.conversationId)));
  });

  api.patch(base, {
    preHandler: guards,
    schema: {
      tags,
      summary: "提交本轮条件增量（任务级 revision 乐观锁，按部位失效）",
      params: selectionTaskParamsSchema,
      body: selectionTaskPatchBodySchema
    }
  }, async request => {
    const { expectedRevision, ...patch } = request.body;
    return ok(request, await applySelectionTaskPatch(
      await context(request, request.params.conversationId),
      patch,
      expectedRevision
    ));
  });

  api.post(`${base}/reports`, {
    preHandler: guards,
    schema: { tags, summary: "确认选型并生成一份综合报告（同一版本重复点击返回已有报告）", params: selectionTaskParamsSchema }
  }, async request => {
    return ok(request, await confirmSelectionReport(await context(request, request.params.conversationId)));
  });

  api.post(`${base}/active-part`, {
    preHandler: guards,
    schema: { tags, summary: "切换当前聚焦部位（不改变条件与版本）", params: selectionTaskParamsSchema, body: selectionActivePartBodySchema }
  }, async request => {
    return ok(request, await setActivePart(await context(request, request.params.conversationId), request.body.partId));
  });
}
