/**
 * 图集档位页接口冒烟（真实隔离库 + Fastify inject）。
 *
 * 这页要把「图集档位」从脚本搬进 B 端，前提是接口能返回**人能核对的信息**。
 * 因此验证四件事：
 * 1. 参考集列表带出 calculationMode / recommendPriority（文档级配置）；
 * 2. 档位行带出构造编号与体系名（否则页面只能显示 uuid）；
 * 3. 档位行可按编号关键字与算法筛选；
 * 4. 集级配置与批量设置可写，且**批量设置不碰数值与来源**。
 *
 * 只读为主；写操作结束后还原，不改变业务数据的最终状态。
 * 用法：npx tsx scripts/check-reference-sets-api.ts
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

const USER_ID = "00000000-0000-4000-8000-0000000000ee";

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1]
    ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });

  await db.execute(sql`insert into users (id, display_name, role) values (${USER_ID}, 'atlas-page-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);

  const app = Fastify({ logger: { level: "error" } });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(errorHandlerPlugin);
  app.decorate("db", db);
  app.decorateRequest("currentUser", null);
  app.decorate("authenticate", async (request: never) => {
    (request as { currentUser: unknown }).currentUser = {
      id: USER_ID, clientType: "B_ADMIN", role: "NORMAL_USER", status: "ACTIVE",
      permissionCodes: Object.values(THERMAL_PERMISSIONS)
    };
  });
  await app.register(thermalRoutes, { prefix: "/api/v1/platform/thermal" });

  const base = "/api/v1/platform/thermal";
  const get = (path: string) => app.inject({ method: "GET", url: `${base}${path}` });
  const bodyOf = (response: { json: () => { data?: Record<string, unknown> } }) =>
    response.json().data ?? {};

  try {
    // ---- 1. 参考集列表带配置字段
    const sets = await get("/sets?page=1&pageSize=5");
    const setItems = (bodyOf(sets).items ?? []) as Array<Record<string, unknown>>;
    const hasConfig = setItems.length > 0 && setItems.every(item =>
      "calculationMode" in item && "recommendPriority" in item);
    check("参考集列表带出文档级配置字段", sets.statusCode === 200 && hasConfig,
      `status=${sets.statusCode} 首条=${String(setItems[0]?.name)} mode=${String(setItems[0]?.calculationMode)}`);

    // ---- 选一个档位最多的集做后续断言
    const richest = await db.execute<{ id: string; name: string; status: string }>(sql`
      select s.id, s.name, s.status from thermal_reference_sets s
      join thermal_reference_rows r on r.set_id = s.id
      group by s.id order by count(r.id) desc limit 1`);
    const target = richest[0];
    check("库内存在可展示的档位数据", Boolean(target?.id), target ? `${target.name}（${target.status}）` : "无");

    const setId = target!.id;
    const rows = await get(`/sets/${setId}/rows?page=1&pageSize=10`);
    const rowItems = (bodyOf(rows).items ?? []) as Array<Record<string, unknown>>;
    check("档位行带出构造编号与体系名",
      rows.statusCode === 200 && rowItems.length > 0
        && rowItems.every(row => typeof row.schemeCode === "string" && typeof row.systemName === "string"),
      `status=${rows.statusCode} 首条=${String(rowItems[0]?.schemeCode)} / ${String(rowItems[0]?.systemName)}`);

    const anyCode = String(rowItems[0]?.schemeCode ?? "");
    const byKeyword = await get(`/sets/${setId}/rows?page=1&pageSize=50&keyword=${encodeURIComponent(anyCode)}`);
    const keywordItems = (bodyOf(byKeyword).items ?? []) as Array<Record<string, unknown>>;
    check("按构造编号关键字筛选生效",
      keywordItems.length > 0 && keywordItems.every(row => String(row.schemeCode).includes(anyCode)),
      `keyword=${anyCode} 命中=${keywordItems.length}`);

    const byMode = await get(`/sets/${setId}/rows?page=1&pageSize=50&calculationMode=LAYERED`);
    const modeItems = (bodyOf(byMode).items ?? []) as Array<Record<string, unknown>>;
    check("按计算方式筛选生效（该集无分层行时返回 0 也算通过）",
      byMode.statusCode === 200 && modeItems.every(row => row.calculationMode === "LAYERED"),
      `分层行=${modeItems.length}`);

    // ---- 2. 批量设置只改设置项
    const twoIds = rowItems.slice(0, 2).map(row => String(row.id));
    const before = rowItems.slice(0, 2);
    const batch = await app.inject({
      method: "POST", url: `${base}/rows/batch-settings`,
      payload: { ids: twoIds, recommendPriority: 7 } as never
    });
    const after = (bodyOf(await get(`/sets/${setId}/rows?page=1&pageSize=10`)).items ?? []) as Array<Record<string, unknown>>;
    const afterRows = after.filter(row => twoIds.includes(String(row.id)));
    check("批量设置只改设置项，不动厚度与 K",
      batch.json().success === true
        && afterRows.length === 2
        && afterRows.every(row => row.recommendPriority === 7)
        && afterRows.every((row, index) => row.kValue === before[index]?.kValue && row.thicknessMm === before[index]?.thicknessMm),
      `updated=${String(bodyOf(batch).updated)} K=${afterRows.map(r => String(r.kValue)).join(",")}`);

    // ---- 还原批量设置，避免污染演示数据
    await app.inject({
      method: "POST", url: `${base}/rows/batch-settings`,
      payload: { ids: twoIds, recommendPriority: null } as never
    });

    // ---- 3. 集级配置（仅草稿可改）
    const draft = await db.execute<{ id: string }>(sql`
      select id from thermal_reference_sets where status = 'DRAFT' limit 1`);
    if (draft[0]?.id) {
      const patch = await app.inject({
        method: "PATCH", url: `${base}/sets/${draft[0].id}`,
        payload: { recommendPriority: 5 } as never
      });
      const saved = bodyOf(patch).recommendPriority;
      check("草稿集可保存文档级优先推荐", patch.statusCode === 200 && saved === 5,
        `status=${patch.statusCode} priority=${String(saved)}`);
      await app.inject({
        method: "PATCH", url: `${base}/sets/${draft[0].id}`,
        payload: { recommendPriority: null } as never
      });
    } else {
      check("草稿集可保存文档级优先推荐", false, "库内没有草稿态参考集");
    }

    // ---- 4. 已发布集：标注可改、原文属性仍锁
    const published = await db.execute<{ id: string; name: string }>(sql`
      select id, name from thermal_reference_sets where status = 'PUBLISHED' limit 1`);
    if (published[0]?.id) {
      const annotate = await app.inject({
        method: "PATCH", url: `${base}/sets/${published[0].id}`,
        payload: { recommendPriority: 9 } as never
      });
      check("已发布集允许保存标注配置（当量/分层、优先推荐）",
        annotate.json().success === true && bodyOf(annotate).recommendPriority === 9,
        `success=${String(annotate.json().success)} priority=${String(bodyOf(annotate).recommendPriority)}`);
      await app.inject({
        method: "PATCH", url: `${base}/sets/${published[0].id}`,
        payload: { recommendPriority: null } as never
      });

      const rename = await app.inject({
        method: "PATCH", url: `${base}/sets/${published[0].id}`,
        payload: { name: "改名应被拒" } as never
      });
      check("已发布集仍拒绝改原文属性（名称），返回业务错误码",
        rename.json().success === false && rename.json().error?.code === 409,
        `code=${String(rename.json().error?.code)} ${String(rename.json().error?.message ?? "").slice(0, 40)}`);
    } else {
      check("已发布集允许保存标注配置（当量/分层、优先推荐）", false, "库内没有已发布集");
      check("已发布集仍拒绝改原文属性（名称），返回业务错误码", false, "库内没有已发布集");
    }
  } finally {
    await app.close();
    await db.execute(sql`delete from users where id = ${USER_ID}`);
    await client.end();
  }

  const failed = results.filter(item => !item.ok);
  for (const item of results) {
    console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}｜${item.detail}`);
  }
  console.log(`\n合计 ${results.length} 项，失败 ${failed.length} 项`);
  if (failed.length) process.exitCode = 1;
}

await main();
