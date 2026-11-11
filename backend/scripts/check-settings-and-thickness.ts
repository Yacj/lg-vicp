/**
 * A3 记录设置 + A4 体系最低厚度：真实库校验（单事务，结束回滚，不留残留）。
 *
 * 覆盖：
 * - 批量设置只改 计算方式/优先级/页次核验，不改数值与来源
 * - 已发布集里的行不允许批量改（整批拒绝，不半批成功）
 * - 厚度规则：同范围重复被拒、范围校验、发布后不可改、只能删草稿
 * - resolveMinThickness：未配置返回 null（不得假设默认值）、已发布才参与
 *
 * 用法：node --import tsx scripts/check-settings-and-thickness.ts [--db-name=xxx]
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../src/db/schema.js";
import type { DbExecutor } from "../src/db/client.js";
import { batchUpdateRowSettings } from "../src/modules/thermal/thermal.service.js";
import {
  createThicknessRule,
  deleteThicknessRule,
  listThicknessRules,
  publishThicknessRule,
  resolveMinThickness,
  updateThicknessRule
} from "../src/modules/construction/thickness-rule.service.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail = "") => results.push({ name, ok, detail });

const ACTOR_ID = "00000000-0000-4000-8000-0000000000ee";
const fakeRequest = {} as never;
const fakeApp = (db: DbExecutor) => ({ db } as never);

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });

  await db.execute(sql`insert into users (id, display_name, role) values (${ACTOR_ID}, 'settings-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);
  const actor = { id: ACTOR_ID, role: "NORMAL_USER", clientType: "B_ADMIN", status: "ACTIVE", permissionCodes: [] } as never;

  let rollback = false;
  try {
    await db.transaction(async tx => {
      // ---------- 夹具：体系 → 方案 → 系列 → 规格 → 参考集 → 两行
      const [system] = await tx.execute(sql`
        insert into insulation_systems (code, name, system_type) values ('SMOKE-SYS', '冒烟体系', 'MOLDED') returning id`).then(rows => rows as unknown as Array<{ id: string }>);
      const [series] = await tx.execute(sql`
        insert into product_series (code, name) values ('SMOKE-SERIES', '冒烟系列') returning id`).then(rows => rows as unknown as Array<{ id: string }>);
      const [spec] = await tx.execute(sql`
        insert into product_specs (series_id, spec_code, thickness_mm) values (${series!.id}, 'SMOKE-SPEC', 50) returning id`).then(rows => rows as unknown as Array<{ id: string }>);
      const [scheme] = await tx.execute(sql`
        insert into construction_schemes (system_id, scheme_code, name, substrate_material)
        values (${system!.id}, 'SMOKE-SCHEME', '冒烟构造', 'CONCRETE') returning id`).then(rows => rows as unknown as Array<{ id: string }>);
      const [set] = await tx.execute(sql`
        insert into thermal_reference_sets (code, name) values ('SMOKE-SET', '冒烟参考集') returning id`).then(rows => rows as unknown as Array<{ id: string }>);

      const rowValues = (thickness: number, k: number) => sql`
        insert into thermal_reference_rows (set_id, scheme_id, product_spec_id, thickness_mm,
          product_thermal_resistance, total_thermal_resistance, k_value,
          raw_thickness, raw_product_resistance, raw_total_resistance, raw_k_value,
          evidence_source, evidence_ref, created_by_id, updated_by_id)
        values (${set!.id}, ${scheme!.id}, ${spec!.id}, ${thickness},
          ${1.2}, ${1.3}, ${k}, ${String(thickness)}, '1.20', '1.30', ${String(k)},
          '冒烟来源', 'P1', ${ACTOR_ID}, ${ACTOR_ID}) returning id`;
      const [rowA] = await tx.execute(rowValues(50, 0.5)).then(rows => rows as unknown as Array<{ id: string }>);
      const [rowB] = await tx.execute(rowValues(75, 0.4)).then(rows => rows as unknown as Array<{ id: string }>);

      // ---------- A3 批量设置
      const batch = await batchUpdateRowSettings(fakeApp(tx), fakeRequest, actor, {
        ids: [rowA!.id, rowB!.id],
        calculationMode: "LAYERED",
        recommendPriority: 1,
        pageLabelVerified: true
      });
      check("批量设置更新 2 条", batch.updated === 2, `updated=${batch.updated}`);

      const [after] = await tx.execute(sql`
        select calculation_mode, recommend_priority, page_label_verified, k_value, evidence_source
        from thermal_reference_rows where id = ${rowA!.id}`).then(rows => rows as unknown as Array<Record<string, unknown>>);
      check("批量设置只改设置项，不动数值与来源",
        after?.calculation_mode === "LAYERED" && Number(after?.recommend_priority) === 1
        && after?.page_label_verified === true && Number(after?.k_value) === 0.5 && after?.evidence_source === "冒烟来源",
        JSON.stringify(after));

      const missing = await batchUpdateRowSettings(fakeApp(tx), fakeRequest, actor, {
        ids: [rowA!.id, "00000000-0000-4000-8000-00000000dead"], pageLabelVerified: false
      }).then(() => "no-error").catch((error: Error) => error.message);
      check("含不存在 ID 时整批拒绝", missing !== "no-error" && String(missing).includes("不存在"), String(missing).slice(0, 60));

      // 集发布后不允许批量改
      await tx.execute(sql`update thermal_reference_sets set status = 'PUBLISHED' where id = ${set!.id}`);
      const blocked = await batchUpdateRowSettings(fakeApp(tx), fakeRequest, actor, {
        ids: [rowA!.id], recommendPriority: 5
      }).then(() => "no-error").catch((error: Error) => error.message);
      check("已发布集不允许批量改设置", blocked !== "no-error", String(blocked).slice(0, 70));

      // ---------- A4 厚度规则
      const created = await createThicknessRule(fakeApp(tx), fakeRequest, actor, system!.id, {
        applicationPart: "EXTERNAL_WALL", calculationMode: "LAYERED", minThicknessMm: 40, maxThicknessMm: 120
      });
      check("新增厚度规则（草稿）", created.status === "DRAFT" && created.minThicknessMm === 40, `status=${created.status}`);

      const duplicate = await createThicknessRule(fakeApp(tx), fakeRequest, actor, system!.id, {
        applicationPart: "EXTERNAL_WALL", calculationMode: "LAYERED", minThicknessMm: 50
      }).then(() => "no-error").catch((error: Error) => error.message);
      check("同体系同范围重复规则被拒", duplicate !== "no-error", String(duplicate).slice(0, 70));

      const badRange = await updateThicknessRule(fakeApp(tx), fakeRequest, actor, created.id, { maxThicknessMm: 20 })
        .then(() => "no-error").catch((error: Error) => error.message);
      check("最大厚度小于最小厚度被拒", badRange !== "no-error", String(badRange).slice(0, 60));

      // 未发布时推荐器不应采用
      const beforePublish = await resolveMinThickness(tx, [system!.id], "EXTERNAL_WALL", "LAYERED");
      check("草稿规则不参与推荐（返回 null）", beforePublish === null, JSON.stringify(beforePublish));

      await publishThicknessRule(fakeApp(tx), fakeRequest, actor, created.id);
      const afterPublish = await resolveMinThickness(tx, [system!.id], "EXTERNAL_WALL", "LAYERED");
      check("发布后推荐器取到最小厚度 40", afterPublish?.minThicknessMm === 40, JSON.stringify(afterPublish?.minThicknessMm));

      const otherPart = await resolveMinThickness(tx, [system!.id], "ROOF", "LAYERED");
      check("未配置的部位返回 null（不套用外墙）", otherPart === null, JSON.stringify(otherPart));

      const immutable = await updateThicknessRule(fakeApp(tx), fakeRequest, actor, created.id, { minThicknessMm: 45 })
        .then(() => "no-error").catch((error: Error) => error.message);
      check("已发布规则不可改", immutable !== "no-error", String(immutable).slice(0, 70));

      const delPublished = await deleteThicknessRule(fakeApp(tx), fakeRequest, actor, created.id)
        .then(() => "no-error").catch((error: Error) => error.message);
      check("已发布规则不可删", delPublished !== "no-error", String(delPublished).slice(0, 70));

      const listed = await listThicknessRules(fakeApp(tx), { page: 1, pageSize: 10, systemId: system!.id });
      check("列表按体系过滤", listed.total === 1 && listed.items[0]?.id === created.id, `total=${listed.total}`);

      // 主动回滚：本次所有写入（含审计）不落库
      rollback = true;
      throw new Error("__ROLLBACK__");
    });
  } catch (error) {
    if (!rollback) throw error;
  } finally {
    await db.execute(sql`delete from audit_logs where actor_user_id = ${ACTOR_ID}`).catch(() => {});
    await db.execute(sql`delete from users where id = ${ACTOR_ID}`).catch(() => {});
    await client.end();
  }

  for (const item of results) console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}｜${item.detail}`);
  const failed = results.filter(item => !item.ok).length;
  console.log(`\n合计 ${results.length} 项，失败 ${failed} 项（事务已回滚，无残留）`);
  process.exit(failed ? 1 : 0);
}

main().catch(error => {
  console.error("检查失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
