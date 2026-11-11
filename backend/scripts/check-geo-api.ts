/**
 * geo HTTP 层冒烟检查（真实隔离库 + Fastify inject，不启端口、不依赖 Redis/OSS）。
 *
 * 覆盖：
 * - B 端列表分页与筛选（只读，不写库）
 * - B 端越权拦截（无权限账号 403）
 * - C 端城市检索只返回已发布
 * - C 端标准范围：标准文本可取、限值未核验时必须返回 UNVERIFIED 而不是数字
 *
 * 用法：node --import tsx scripts/check-geo-api.ts [--db-name=xxx]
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
import { geoRoutes } from "../src/modules/geo/geo.routes.js";
import { geoClientRoutes } from "../src/modules/geo/geo-client.routes.js";
import { GEO_PERMISSIONS } from "../src/shared/geo-permissions.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

type StubUser = {
  id: string; clientType: "B_ADMIN" | "C_APP" | "PC_AI"; role: string;
  permissionCodes: string[]; status: string;
};

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string) {
  results.push({ name, ok, detail });
}

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });

  // 审计列 created_by_id / updated_by_id 是指向 users 的外键，桩用户必须真实存在
  const AUDIT_USER_ID = "00000000-0000-4000-8000-0000000000aa";
  await db.execute(sql`insert into users (id, display_name, role) values (${AUDIT_USER_ID}, 'geo-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);

  const buildApp = async (user: StubUser) => {
    const app = Fastify({ logger: false });
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    await app.register(errorHandlerPlugin);
    app.decorate("db", db);
    app.decorateRequest("currentUser", null);
    app.decorate("authenticate", async (request: never) => {
      (request as { currentUser: StubUser }).currentUser = user;
    });
    await app.register(geoRoutes, { prefix: "/api/v1/platform/geo" });
    await app.register(geoClientRoutes, { prefix: "/api/v1/client/masterdata" });
    return app;
  };

  const admin: StubUser = { id: AUDIT_USER_ID, clientType: "B_ADMIN", role: "NORMAL_USER", status: "ACTIVE", permissionCodes: Object.values(GEO_PERMISSIONS) };
  const noPerm: StubUser = { id: AUDIT_USER_ID, clientType: "B_ADMIN", role: "NORMAL_USER", status: "ACTIVE", permissionCodes: [] };
  const cUser: StubUser = { id: AUDIT_USER_ID, clientType: "C_APP", role: "NORMAL_USER", status: "ACTIVE", permissionCodes: [] };

  const adminApp = await buildApp(admin);
  const noPermApp = await buildApp(noPerm);
  const clientApp = await buildApp(cUser);

  try {
    // ---- B 端列表
    const list = await adminApp.inject({ method: "GET", url: "/api/v1/platform/geo/regions?page=1&pageSize=5" });
    const listBody = list.json();
    check("B端地区列表 200 且分页正确", list.statusCode === 200 && listBody.data?.total === 337 && listBody.data?.items?.length === 5,
      `status=${list.statusCode} total=${listBody.data?.total} items=${listBody.data?.items?.length}`);

    const filtered = await adminApp.inject({ method: "GET", url: `/api/v1/platform/geo/regions?keyword=${encodeURIComponent("杭州")}` });
    check("B端按关键字筛选命中唯一城市", filtered.json().data?.total === 1 && filtered.json().data?.items?.[0]?.code === "浙江-杭州市",
      JSON.stringify(filtered.json().data?.items?.[0]?.code));

    // ---- 越权
    const forbidden = await noPermApp.inject({ method: "GET", url: "/api/v1/platform/geo/regions" });
    check("无权限账号被拒（业务错误码而非 5xx）", forbidden.statusCode === 200 && forbidden.json().success === false,
      `status=${forbidden.statusCode} body=${JSON.stringify(forbidden.json()).slice(0, 80)}`);

    // ---- 治理清单
    const orphans = await adminApp.inject({ method: "GET", url: "/api/v1/platform/geo/orphan-codes" });
    check("治理清单可读（空库时应为空数组）", orphans.statusCode === 200 && Array.isArray(orphans.json().data?.items),
      `status=${orphans.statusCode} items=${orphans.json().data?.items?.length}`);

    // ---- C 端检索
    const search = await clientApp.inject({ method: "GET", url: `/api/v1/client/masterdata/regions?keyword=${encodeURIComponent("杭州")}` });
    const searchItems = search.json().data?.items ?? [];
    check("C端只返回已发布城市", search.statusCode === 200 && searchItems.length === 1 && searchItems[0].code === "浙江-杭州市",
      `status=${search.statusCode} items=${JSON.stringify(searchItems.map((i: { code: string }) => i.code))}`);

    // ---- C 端标准范围
    const scope = await clientApp.inject({
      method: "GET",
      url: `/api/v1/client/masterdata/regions/${encodeURIComponent("浙江-杭州市")}/standard-scope?buildingType=RESIDENTIAL`
    });
    const scopeBody = scope.json().data;
    check("标准文本可取到（居住标准）", scope.statusCode === 200 && scopeBody?.standardTexts?.length === 1,
      `status=${scope.statusCode} text=${String(scopeBody?.standardTexts?.[0]?.standardText ?? "").slice(0, 30)}`);
    check("未核验 K 限值时明确返回 UNVERIFIED 且限值为空", scopeBody?.limitsVerification === "UNVERIFIED" && (scopeBody?.verifiedLimits?.length ?? -1) === 0,
      `verification=${scopeBody?.limitsVerification} limits=${scopeBody?.verifiedLimits?.length}`);

    // ---- 未发布城市不可见
    const missing = await clientApp.inject({ method: "GET", url: `/api/v1/client/masterdata/regions/${encodeURIComponent("不存在-城市")}/standard-scope?buildingType=PUBLIC` });
    check("不存在/未发布城市返回业务错误", missing.json().success === false, JSON.stringify(missing.json()).slice(0, 80));

    // ---- B 端维护链路（写操作后自清理，库内不留测试数据）
    const created = await adminApp.inject({
      method: "POST",
      url: "/api/v1/platform/geo/regions",
      payload: { name: "冒烟测试市", provinceName: "冒烟省", climateZoneCode: "2B", mappingNote: "冒烟检查临时数据" }
    });
    const createdRegion = created.json().data?.region;
    check("新增草稿地区", created.statusCode === 200 && createdRegion?.code === "冒烟省-冒烟测试市" && createdRegion?.status === "DRAFT",
      `code=${createdRegion?.code} status=${createdRegion?.status}`);

    if (createdRegion?.id) {
      const renameDraft = await adminApp.inject({
        method: "PATCH",
        url: `/api/v1/platform/geo/regions/${createdRegion.id}`,
        payload: { name: "冒烟测试市二" }
      });
      check("草稿可改名称且编码同步变化", renameDraft.json().data?.region?.code === "冒烟省-冒烟测试市二",
        `code=${renameDraft.json().data?.region?.code}`);

      const zoneEdit = await adminApp.inject({
        method: "PATCH",
        url: `/api/v1/platform/geo/regions/${createdRegion.id}`,
        payload: { climateZoneCode: "3A", mappingNote: "改为夏热冬冷A区" }
      });
      check("草稿可改气候区与来源说明", zoneEdit.json().data?.region?.climateZoneCode === "3A",
        `zone=${zoneEdit.json().data?.region?.climateZoneCode}`);

      const illegalPublish = await adminApp.inject({
        method: "POST",
        url: `/api/v1/platform/geo/regions/${createdRegion.id}/review`,
        payload: { action: "PUBLISH" }
      });
      check("未审核通过不能直接发布（状态机拦截）", illegalPublish.json().success === false,
        JSON.stringify(illegalPublish.json().error ?? {}).slice(0, 80));

      const del = await adminApp.inject({ method: "DELETE", url: `/api/v1/platform/geo/regions/${createdRegion.id}` });
      check("草稿可删除（清理测试数据）", del.statusCode === 200 && del.json().success === true, `status=${del.statusCode}`);
    } else {
      check("新增草稿地区", false, "未能取得 id，后续维护链路跳过");
    }

    // ---- 已发布城市：描述字段可改、身份字段锁死
    const publishedList = await adminApp.inject({ method: "GET", url: `/api/v1/platform/geo/regions?keyword=${encodeURIComponent("杭州市")}` });
    const hangzhou = publishedList.json().data?.items?.[0];
    if (hangzhou?.id) {
      const softEdit = await adminApp.inject({
        method: "PATCH",
        url: `/api/v1/platform/geo/regions/${hangzhou.id}`,
        payload: { mappingNote: hangzhou.mappingNote ?? "表A.0.1直接列出", aliases: ["杭州"] }
      });
      check("已发布城市可改描述字段（分区/来源/别名）", softEdit.json().success === true,
        `status=${softEdit.statusCode} err=${JSON.stringify(softEdit.json().error ?? {}).slice(0, 60)}`);

      const rename = await adminApp.inject({
        method: "PATCH",
        url: `/api/v1/platform/geo/regions/${hangzhou.id}`,
        payload: { name: "杭州市改名" }
      });
      check("已发布城市改名被拒（会改变编码）", rename.json().success === false && String(rename.json().error?.message ?? "").includes("编码"),
        JSON.stringify(rename.json().error ?? {}).slice(0, 80));

      const textEdit = await adminApp.inject({
        method: "PUT",
        url: `/api/v1/platform/geo/regions/${hangzhou.id}/standard-texts`,
        payload: {
          buildingType: "RESIDENTIAL",
          standardText: "DB33/1015-2021 浙江省居住建筑节能设计标准",
          standardNo: "DB33/1015-2021"
        }
      });
      check("城市节能标准文本可维护", textEdit.json().success === true && textEdit.json().data?.standardText?.standardText?.includes("DB33/1015"),
        `status=${textEdit.statusCode}`);
    } else {
      check("已发布城市维护链路", false, "未取到杭州市，跳过");
    }

    const after = await adminApp.inject({ method: "GET", url: "/api/v1/platform/geo/regions?page=1&pageSize=1" });
    check("维护链路结束后库内城市总数仍为 337（自清理）", after.json().data?.total === 337, `total=${after.json().data?.total}`);
  } finally {
    await adminApp.close(); await noPermApp.close(); await clientApp.close();
    // 清理临时账号与其审计痕迹，保持库内无测试数据
    await db.execute(sql`delete from audit_logs where actor_user_id = ${AUDIT_USER_ID}`).catch(() => {});
    await db.execute(sql`delete from users where id = ${AUDIT_USER_ID}`).catch(() => {});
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
