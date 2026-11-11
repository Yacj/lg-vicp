/**
 * 标准限值录入冒烟检查（真实隔离库 + Fastify inject）。
 *
 * 验证 A2 的四件事：
 * 1. 同一城市+标准版本下，外墙与屋面可以各存一行（唯一键已含部位与类型）；
 * 2. 同部位同类型重复录入被拒（业务错误码，不是 500）；
 * 3. 只填部位不填建筑类型被拒（不允许半条限定）；
 * 4. 列表能按部位/建筑类型筛选，页次与严格小于标记可读写。
 *
 * 用法：node --import tsx scripts/check-standard-limits-api.ts [--db-name=xxx]
 * 结束后清理临时用户与限值行，库内不留测试数据。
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
import { thermalRoutes } from "../src/modules/thermal/thermal.routes.js";
import { THERMAL_PERMISSIONS } from "../src/shared/thermal-permissions.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail = "") => results.push({ name, ok, detail });

const USER_ID = "00000000-0000-4000-8000-0000000000dd";
const CITY_CODE = "浙江-杭州市";
const CITY_NAME = "杭州市";
const BASIS_CODE = "SMOKE-GB50176";
const BASIS_NAME = "冒烟用测试标准";

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });

  // 审计列指向 users，桩账号必须真实存在
  await db.execute(sql`insert into users (id, display_name, role) values (${USER_ID}, 'limit-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);

  const app = Fastify({ logger: { level: "error" } });
  app.setValidatorCompiler(validatorCompiler); app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("db", db); app.decorateRequest("currentUser", null);
  app.decorate("authenticate", async (request: never) => {
    (request as { currentUser: unknown }).currentUser = {
      id: USER_ID, clientType: "B_ADMIN", role: "NORMAL_USER", status: "ACTIVE",
      permissionCodes: Object.values(THERMAL_PERMISSIONS)
    };
  });
  await app.register(thermalRoutes, { prefix: "/api/v1/platform/thermal" });

  const base = "/api/v1/platform/thermal/standard-limits";
  const create = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: base, payload: payload as never });
  const bodyOf = (response: { json: () => { data?: Record<string, unknown> } }) => response.json().data ?? {};

  try {
    // ---- 外墙限值
    const wall = await create({
      regionCode: CITY_CODE, regionName: CITY_NAME,
      basisCode: BASIS_CODE, basisName: BASIS_NAME,
      clauseRef: "3.2.1", limitKValue: 0.3,
      applicationPart: "EXTERNAL_WALL", buildingType: "PUBLIC",
      limitKExclusive: false, sourcePageLabel: "22"
    });
    const wallRow = bodyOf(wall);
    check("新增外墙限值（带部位/类型/页次）", wall.statusCode === 200 && wallRow.applicationPart === "EXTERNAL_WALL" && wallRow.sourcePageLabel === "22",
      `status=${wall.statusCode} part=${String(wallRow.applicationPart)} page=${String(wallRow.sourcePageLabel)}`);

    // ---- 屋面同键不同部位：必须允许（旧唯一索引会拦死）
    const roof = await create({
      regionCode: CITY_CODE, regionName: CITY_NAME,
      basisCode: BASIS_CODE, basisName: BASIS_NAME,
      clauseRef: "3.2.2", limitKValue: 0.25,
      applicationPart: "ROOF", buildingType: "PUBLIC",
      limitKExclusive: true, sourcePageLabel: "23"
    });
    const roofRow = bodyOf(roof);
    check("同城市同标准版本下屋面可独立成行", roof.statusCode === 200 && roofRow.applicationPart === "ROOF" && roofRow.limitKExclusive === true,
      `status=${roof.statusCode} part=${String(roofRow.applicationPart)} exclusive=${String(roofRow.limitKExclusive)}`);

    // ---- 重复同键
    const duplicate = await create({
      regionCode: CITY_CODE, regionName: CITY_NAME,
      basisCode: BASIS_CODE, basisName: BASIS_NAME,
      clauseRef: "3.2.1", limitKValue: 0.31,
      applicationPart: "EXTERNAL_WALL", buildingType: "PUBLIC"
    });
    check("同部位同建筑类型重复录入被拒（业务错误码）", duplicate.json().success === false,
      JSON.stringify(duplicate.json().error ?? {}).slice(0, 90));

    // ---- 只填一半
    const halfScoped = await create({
      regionCode: CITY_CODE, regionName: CITY_NAME,
      basisCode: BASIS_CODE, basisName: BASIS_NAME,
      clauseRef: "3.2.3", limitKValue: 0.28, applicationPart: "ROOF"
    });
    check("只填部位不填建筑类型被拒", halfScoped.json().success === false,
      JSON.stringify(halfScoped.json().error ?? {}).slice(0, 90));

    // ---- 列表筛选
    const filtered = await app.inject({ method: "GET", url: `${base}?regionCode=${encodeURIComponent(CITY_CODE)}&applicationPart=ROOF` });
    const items = (filtered.json().data?.items ?? []) as Array<{ applicationPart: string | null }>;
    check("按部位筛选只返回屋面行", filtered.statusCode === 200 && items.length === 1 && items[0]?.applicationPart === "ROOF",
      `count=${items.length} first=${String(items[0]?.applicationPart)}`);

    // ---- 页次可改
    if (roofRow.id) {
      const patched = await app.inject({
        method: "PATCH",
        url: `${base}/${roofRow.id}`,
        payload: { sourcePageLabel: "23-24", limitKValue: 0.24 } as never
      });
      const patchedRow = bodyOf(patched);
      check("页次与限值可修改", patched.statusCode === 200 && patchedRow.sourcePageLabel === "23-24",
        `page=${String(patchedRow.sourcePageLabel)} k=${String(patchedRow.limitKValue)}`);

      const illegal = await app.inject({
        method: "PATCH",
        url: `${base}/${roofRow.id}`,
        payload: { buildingType: null } as never
      });
      check("改成只有部位没有类型被拒", illegal.json().success === false,
        JSON.stringify(illegal.json().error ?? {}).slice(0, 90));
    }
  } finally {
    await app.close();
    await db.execute(sql`delete from thermal_standard_limits where basis_code = ${BASIS_CODE}`).catch(() => {});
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
