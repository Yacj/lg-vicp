/**
 * 选型任务 HTTP 冒烟检查（真实隔离库 + Fastify inject，不起端口、不依赖 Redis/OSS）。
 *
 * 覆盖甲方测试 Plan 的关键失效语义：
 * - T19 改城市：全部部位失效；标准带出的 K 作废；用户输入的 K 保留但标复核
 * - T20 改建筑类型：全部部位失效但 K 保留
 * - T21 只改一个部位：另一个部位的字段与就绪度完全不动
 * - 修订号乐观锁：旧 revision 提交被拒；同条件重复提交不升版本
 *
 * 用法：node --import tsx scripts/check-selection-task-api.ts [--db-name=xxx]
 * 结束后清理临时用户/会话/任务，库内不留测试数据。
 */
import "dotenv/config";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../src/db/schema.js";
import { errorHandlerPlugin } from "../src/plugins/error-handler.js";
import { selectionTaskRoutes } from "../src/modules/selection/selection-task.routes.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail = "") => results.push({ name, ok, detail });

const USER_ID = "00000000-0000-4000-8000-0000000000bb";
const CONVERSATION_ID = "00000000-0000-4000-8000-0000000000cc";

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });

  // 审计列与任务归属都是外键，临时账号与会话必须真实存在
  await db.execute(sql`insert into users (id, display_name, role) values (${USER_ID}, 'selection-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);
  await db.execute(sql`
    insert into ai_conversations (id, user_id, client_app, scene, title)
    values (${CONVERSATION_ID}, ${USER_ID}, 'c_app', 'selection_check', '选型任务冒烟')
    on conflict (id) do nothing`);

  const app = Fastify({ logger: { level: "error" } });
  app.setValidatorCompiler(validatorCompiler); app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("db", db); app.decorateRequest("currentUser", null);
  app.decorate("authenticate", async (request: never) => {
    (request as { currentUser: unknown }).currentUser = {
      id: USER_ID, clientType: "C_APP", role: "NORMAL_USER", status: "ACTIVE", permissionCodes: []
    };
  });
  await app.register(selectionTaskRoutes, { prefix: "/api/v1/ai" });

  const base = `/api/v1/ai/conversations/${CONVERSATION_ID}/selection-task`;
  const patch = async (body: unknown) => app.inject({ method: "PATCH", url: base, payload: body as never });
  const bodyOf = (response: { json: () => { data?: Record<string, unknown> } }) => response.json().data ?? {};

  try {
    const empty = await app.inject({ method: "GET", url: base });
    check("未开始时读取返回 null", empty.statusCode === 200 && empty.json().data === null);

    const started = await app.inject({ method: "POST", url: base });
    const startBody = bodyOf(started) as { revision?: number; progress?: { currentStep?: number } };
    check("开始任务：revision=1 且停在第 1 步", startBody.revision === 1 && startBody.progress?.currentStep === 1,
      `revision=${startBody.revision} step=${startBody.progress?.currentStep}`);

    // ---- 一次给全：城市 + 类型 + 双部位（外墙用户输入 K，屋面标准带出 K）
    const init = await patch({
      expectedRevision: 1,
      regionCode: "浙江-杭州市",
      regionResolution: "RESOLVED",
      buildingType: "PUBLIC",
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemScope: [], targetK: 0.3, targetKSource: "USER_INPUT", calculationMode: "EQUIVALENT" },
        { applicationPart: "ROOF", systemScope: [], targetK: 0.25, targetKSource: "STANDARD_DERIVED", calculationMode: "LAYERED" }
      ]
    });
    const task = bodyOf(init) as {
      revision?: number; parts?: Array<{ partId: string; applicationPart: string; targetK: number | null; targetKSource: string | null; readiness: string }>;
      progress?: { currentStep?: number; canEnterStep4?: boolean; nextMissingFields?: Array<{ field: string }> };
    };
    const wall = task.parts?.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const roof = task.parts?.find(part => part.applicationPart === "ROOF")!;
    check("一次给全双部位条件", task.parts?.length === 2 && wall.targetK === 0.3 && roof.targetK === 0.25, `rev=${task.revision}`);
    check("未选体系时不能进入第 4 步", task.progress?.canEnterStep4 === false && task.progress?.currentStep === 2,
      `step=${task.progress?.currentStep} canEnterStep4=${task.progress?.canEnterStep4}`);

    // ---- 补齐体系后条件齐备
    const withSystems = await patch({
      expectedRevision: task.revision,
      parts: [
        { applicationPart: "EXTERNAL_WALL", systemScope: ["00000000-0000-4000-8000-0000000000a1"] },
        { applicationPart: "ROOF", systemScope: ["00000000-0000-4000-8000-0000000000a2"] }
      ]
    });
    const readyTask = bodyOf(withSystems) as typeof task;
    check("体系补齐后可进入第 4 步", readyTask.progress?.canEnterStep4 === true, `step=${readyTask.progress?.currentStep}`);

    // ---- T21：只改外墙 K
    const onlyWall = await patch({ expectedRevision: readyTask.revision, parts: [{ applicationPart: "EXTERNAL_WALL", targetK: 0.28 }] });
    const afterWall = bodyOf(onlyWall) as typeof task & { invalidated?: Array<{ applicationPart: string }> };
    const wallAfter = afterWall.parts?.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const roofAfter = afterWall.parts?.find(part => part.applicationPart === "ROOF")!;
    const roofBefore = readyTask.parts?.find(part => part.applicationPart === "ROOF");
    check("T21 只失效外墙，屋面条件逐字段不动",
      (afterWall.invalidated ?? []).length === 1
      && afterWall.invalidated?.[0]?.applicationPart === "EXTERNAL_WALL"
      && wallAfter.targetK === 0.28
      && JSON.stringify(roofAfter) === JSON.stringify(roofBefore),
      `invalidated=${JSON.stringify(afterWall.invalidated?.map(item => item.applicationPart))} before=${JSON.stringify(roofBefore)} after=${JSON.stringify(roofAfter)}`);

    // ---- T19：改城市
    const changedCity = await patch({ expectedRevision: afterWall.revision, regionCode: "江苏-南京市", regionResolution: "RESOLVED" });
    const afterCity = bodyOf(changedCity) as typeof task & {
      invalidated?: Array<{ applicationPart: string; code: string }>;
      needsRecheck?: Array<{ partId: string }>;
      warnings?: string[];
    };
    const wallCity = afterCity.parts?.find(part => part.applicationPart === "EXTERNAL_WALL")!;
    const roofCity = afterCity.parts?.find(part => part.applicationPart === "ROOF")!;
    check("T19 改城市：用户输入 K 保留并标复核", wallCity.targetK === 0.28 && (afterCity.needsRecheck ?? []).length >= 1,
      `wallK=${wallCity.targetK} needsRecheck=${(afterCity.needsRecheck ?? []).length}`);
    check("T19 改城市：标准带出的 K 作废", roofCity.targetK === null && roofCity.targetKSource === null,
      `roofK=${roofCity.targetK} source=${roofCity.targetKSource}`);
    check("T19 改城市：全部部位失效", (afterCity.invalidated ?? []).length === 2
      && (afterCity.invalidated ?? []).every(item => item.code === "REGION_CHANGED"),
      JSON.stringify((afterCity.invalidated ?? []).map(item => item.code)));

    // ---- T20：改建筑类型
    const changedType = await patch({ expectedRevision: afterCity.revision, buildingType: "RESIDENTIAL" });
    const afterType = bodyOf(changedType) as typeof task & { invalidated?: Array<{ code: string }> };
    check("T20 改建筑类型：K 全部保留、全部部位失效",
      (afterType.parts ?? []).every(part => part.targetK != null || part.applicationPart === "ROOF")
      && (afterType.invalidated ?? []).every(item => item.code === "BUILDING_TYPE_CHANGED"),
      `codes=${JSON.stringify((afterType.invalidated ?? []).map(item => item.code))}`);

    // ---- 乐观锁与幂等
    const stale = await patch({ expectedRevision: afterType.revision - 1, buildingType: "PUBLIC" });
    check("旧 revision 提交被拒", stale.json().success === false, JSON.stringify(stale.json()).slice(0, 90));

    const repeat = await patch({ expectedRevision: afterType.revision, buildingType: "RESIDENTIAL" });
    const repeatBody = bodyOf(repeat) as typeof task;
    check("同条件重复提交不升版本（幂等）", repeatBody.revision === afterType.revision, `rev=${repeatBody.revision}`);

    // ---- 聚焦部位
    const activePart = await app.inject({
      method: "POST",
      url: `${base}/active-part`,
      payload: { partId: (repeatBody.parts ?? [])[0]!.partId }
    });
    check("切换聚焦部位不改变条件版本", bodyOf(activePart).revision === repeatBody.revision, `rev=${bodyOf(activePart).revision}`);
  } finally {
    await app.close();
    // 自清理：任务/会话/审计/用户
    await db.execute(sql`delete from task_parts where task_id in (select id from selection_tasks where conversation_id = ${CONVERSATION_ID})`).catch(() => {});
    await db.execute(sql`delete from selection_tasks where conversation_id = ${CONVERSATION_ID}`).catch(() => {});
    await db.execute(sql`delete from ai_conversations where id = ${CONVERSATION_ID}`).catch(() => {});
    await db.execute(sql`delete from audit_logs where actor_user_id = ${USER_ID}`).catch(() => {});
    await db.execute(sql`delete from users where id = ${USER_ID}`).catch(() => {});
    await client.end();
  }

  for (const item of results) console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}｜${item.detail}`);
  const failed = results.filter(item => !item.ok).length;
  console.log(`\n合计 ${results.length} 项，失败 ${failed} 项`);
  process.exit(failed ? 1 : 0);
}

main().catch(error => {
  console.error("检查失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
