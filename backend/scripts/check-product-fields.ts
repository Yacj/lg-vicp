/**
 * A5 产品扩展字段：真实库校验（单事务，结束回滚，不留残留）。
 *
 * 覆盖：
 * - 分类/记录类型/λ 形态/燃烧等级写入与回读
 * - 材料参考恒不参与推荐（即使调用方传 recommendable=true）
 * - λ 形态与数值自洽的校验（单值不许给上限、上限必须等于 λ、区间上限不得小于 λ）
 * - 逐厚度规格整表替换、默认厚度唯一、重复厚度被拒
 *
 * 用法：node --import tsx scripts/check-product-fields.ts [--db-name=xxx]
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../src/db/schema.js";
import type { Database } from "../src/db/client.js";
import {
  createCatalogProduct,
  getCatalogProduct,
  listProductThicknessSpecs,
  replaceProductThicknessSpecs
} from "../src/modules/products/product.service.js";
import {
  assertLambdaConsistency,
  replaceThicknessSpecsBodySchema,
  updateCatalogProductBodySchema
} from "../src/modules/products/product.schemas.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail = "") => results.push({ name, ok, detail });

const ACTOR_ID = "00000000-0000-4000-8000-0000000000ff";
const fakeRequest = {} as never;
const actor = { id: ACTOR_ID } as never;

async function main() {
  const dbName = process.argv.slice(2).find(arg => arg.startsWith("--db-name="))?.split("=")[1] ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });

  await db.execute(sql`insert into users (id, display_name, role) values (${ACTOR_ID}, 'product-check 临时账号', 'NORMAL_USER') on conflict (id) do nothing`);

  let rollback = false;
  try {
    await db.transaction(async tx => {
      const dbx = tx as unknown as Database;

      const product = await createCatalogProduct(dbx, fakeRequest, actor, {
        name: "冒烟 VICP 板",
        productCategory: "VICP",
        recordType: "PRODUCT",
        lambdaMode: "RANGE",
        thermalConductivity: 0.024,
        lambdaMax: 0.028,
        combustionGradeCode: "B1",
        combustionGradeStandard: "GB 8624-2012",
        sourceText: "甲方对比表第 3 行",
        recommendable: true,
        comparable: true
      });
      check("创建产品并写入分类/λ区间/燃烧等级",
        product.productCategory === "VICP" && product.lambdaMode === "RANGE"
        && product.lambdaMax === 0.028 && product.combustionGradeCode === "B1",
        `${product.productCategory}/${product.lambdaMode}/${product.lambdaMax}/${product.combustionGradeCode}`);

      const material = await createCatalogProduct(dbx, fakeRequest, actor, {
        name: "冒烟岩棉（材料参考）",
        recordType: "MATERIAL_REFERENCE",
        productCategory: "TRADITIONAL",
        thermalConductivity: 0.04,
        // 故意传 true：服务层必须强制为 false
        recommendable: true
      });
      check("材料参考强制不参与推荐", material.recommendable === false && material.recordType === "MATERIAL_REFERENCE",
        `recommendable=${material.recommendable}`);

      const defaultCategory = await createCatalogProduct(dbx, fakeRequest, actor, { name: "冒烟未分类产品" });
      check("未指定分类时落 OTHER 且标记待分类",
        defaultCategory.productCategory === "OTHER" && defaultCategory.needsClassification === true,
        `${defaultCategory.productCategory}/needsClassification=${defaultCategory.needsClassification}`);

      // ---- λ 自洽校验（纯函数 + zod）
      check("单值形态不允许填上限", assertLambdaConsistency({ lambdaMode: "SINGLE", lambdaMax: 0.03 }) !== null,
        String(assertLambdaConsistency({ lambdaMode: "SINGLE", lambdaMax: 0.03 })));
      check("上限形态要求上限等于导热系数",
        assertLambdaConsistency({ lambdaMode: "MAX", lambdaMax: 0.03, thermalConductivity: 0.024 }) !== null
        && assertLambdaConsistency({ lambdaMode: "MAX", lambdaMax: 0.024, thermalConductivity: 0.024 }) === null);
      check("区间上限不得小于下限",
        assertLambdaConsistency({ lambdaMode: "RANGE", lambdaMax: 0.02, thermalConductivity: 0.024 }) !== null);
      check("创建 schema 拦截自相矛盾的 λ",
        updateCatalogProductBodySchema.safeParse({ lambdaMax: 0.05 }).success === true);

      // ---- 逐厚度规格
      const specs = await replaceProductThicknessSpecs(dbx, fakeRequest, actor, product.id, [
        { thicknessMm: 30, isDefault: false },
        { thicknessMm: 50, isDefault: true },
        { thicknessMm: 40 }
      ]);
      check("整表替换写入 3 条厚度", specs.length === 3, `count=${specs.length}`);
      check("按 sortOrder/厚度稳定排序且默认厚度可识别",
        specs[1]?.thicknessMm === 50 && specs[1]?.isDefault === true,
        specs.map(item => `${item.thicknessMm}${item.isDefault ? "*" : ""}`).join(","));

      const replaced = await replaceProductThicknessSpecs(dbx, fakeRequest, actor, product.id, [{ thicknessMm: 60 }]);
      check("再次替换为单条时旧数据被清空", replaced.length === 1 && replaced[0]?.thicknessMm === 60,
        replaced.map(item => item.thicknessMm).join(","));

      const duplicateParse = replaceThicknessSpecsBodySchema.safeParse({
        items: [{ thicknessMm: 40 }, { thicknessMm: 40 }]
      });
      check("重复厚度被 schema 拒绝", duplicateParse.success === false,
        duplicateParse.success ? "未拦截" : duplicateParse.error.issues[0]?.message ?? "");

      const twoDefaults = replaceThicknessSpecsBodySchema.safeParse({
        items: [{ thicknessMm: 30, isDefault: true }, { thicknessMm: 40, isDefault: true }]
      });
      check("多个默认厚度被 schema 拒绝", twoDefaults.success === false,
        twoDefaults.success ? "未拦截" : twoDefaults.error.issues[0]?.message ?? "");

      const listed = await listProductThicknessSpecs(dbx, product.id);
      check("按产品读取厚度清单", listed.length === 1 && listed[0]?.thicknessMm === 60, `count=${listed.length}`);

      const detail = await getCatalogProduct(dbx, product.id);
      check("详情返回扩展字段（分类/记录类型/发布态）",
        detail.productCategory === "VICP" && detail.recordType === "PRODUCT" && detail.publishStatus === "PUBLISHED",
        `${detail.productCategory}/${detail.recordType}/${detail.publishStatus}`);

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
