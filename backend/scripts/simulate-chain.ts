/**
 * 端到端链路走查：城市 → 建筑类型 → 系统 → 传热系数 → 当量/分层 → 推荐 → 产品核对。
 *
 * 全部走真实库（隔离库）+ 客户源文件（系统说明 xlsx）。
 * 目的不是"跑通"，而是**精确定位断在哪一步、缺多少数据**。
 *
 * 用法：node --import tsx scripts/simulate-chain.ts
 */
import "dotenv/config";
import ExcelJS from "exceljs";
import { config } from "dotenv";
import postgres from "postgres";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const CITY = "杭州";
const BUILDING = "PUBLIC";
const TARGET_K = 0.3;

type Step = { no: number; name: string; ok: boolean; detail: string };
const steps: Step[] = [];
const add = (no: number, name: string, ok: boolean, detail: string) => steps.push({ no, name, ok, detail });

async function main() {
  const dbName = process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });

  console.log(`走查参数：城市=${CITY} 建筑类型=${BUILDING} 目标K=${TARGET_K}\n`);

  // ---- 1 城市
  const cities = await sql`select code, name, province_name, climate_zone_code, status from regions where name like ${"%" + CITY + "%"}`;
  const city = cities[0];
  add(1, "城市解析", Boolean(city && cities.length === 1),
    city ? `${city.code}（${city.province_name}，气候区 ${city.climate_zone_code}）命中 ${cities.length} 条` : "未命中");

  // ---- 2 气候区语义
  const zone = city ? await sql`select code, name, level_one_name, design_principle from climate_zones where code = ${city.climate_zone_code}` : [];
  add(2, "气候区定义", zone.length > 0,
    zone[0] ? `${zone[0].code} ${zone[0].name}（${zone[0].level_one_name ?? "—"}）设计原则=${zone[0].design_principle ? "有" : "空"}` : "缺气候区定义");

  // ---- 3 建筑节能标准文本
  const std = city ? await sql`select building_type, standard_text, status from region_standard_texts where region_id = (select id from regions where code = ${city.code}) and building_type = ${BUILDING}` : [];
  add(3, "节能标准文本", std.length > 0, std[0] ? `${std[0].standard_text}（${std[0].status}）` : "该城市缺公共建筑标准文本");

  // ---- 4 目标 K 的限值（是否需要用户自填）
  const limit = city ? await sql`
    select limit_k_value, application_part, building_type, source_page_label, status
    from thermal_standard_limits
    where region_code = ${city.code} and status = 'PUBLISHED' limit 1` : [];
  add(4, "标准限值（能否自动带出 K）", limit.length > 0,
    limit[0] ? `${limit[0].limit_k_value} K（${limit[0].application_part}/${limit[0].building_type}）` : "无已发布限值 → 目标 K 只能由用户输入");

  // ---- 5 系统：客户说话 → 命中已发布体系
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile("../plan/热工计算汇总表中按标准当量计算和分层计算系统说明.xlsx");
  const ws = wb.getWorksheet("Sheet1")!;
  const cell = (r: number, c: number) => String(ws.getRow(r).getCell(c).text ?? "").trim();
  const spec: Array<{ parent: string; sub: string; eqPage: string; layerPage: string; note: string }> = [];
  for (let r = 4; r <= ws.rowCount; r++) {
    const parent = cell(r, 2); const sub = cell(r, 3);
    if (!parent && !sub) continue;
    spec.push({ parent, sub, eqPage: cell(r, 5), layerPage: cell(r, 7), note: cell(r, 8) });
  }
  const systems = await sql`select code, name, status from insulation_systems where status = 'PUBLISHED'`;
  // 客户说法：「Ⅰ型VICP薄抹灰」
  const wanted = spec.find(item => item.sub.includes("Ⅰ型VICP薄抹灰外保温系统"));
  const matched = systems.filter(row => wanted && (row.name === wanted.sub || wanted.sub.includes(row.name) || row.name.includes(wanted.sub)));
  add(5, "体系命中", matched.length === 1,
    matched.length === 1 ? `命中 ${matched[0].name}`
      : `源文件有「${wanted?.sub ?? "?"}」，库里 ${systems.length} 条已发布体系（${systems.map(s => s.name).join("、")}）→ 对不上`);

  // ---- 6 算法：看该分系统有没有分层页
  const modes = !wanted ? [] : [wanted.eqPage ? "EQUIVALENT" : null, wanted.layerPage ? "LAYERED" : null].filter(Boolean);
  add(6, "算法可选项（由页次决定）", modes.length > 0,
    wanted ? `当量页=${wanted.eqPage || "无"} 分层页=${wanted.layerPage || "无"} → ${
      modes.length === 1 ? `唯一，自动用 ${modes[0]}，不该追问` : modes.length === 2 ? "两套都有，必须问" : "两套都没有，不能进第4步"
    }` : "系统未命中，无法判定");

  // ---- 7 知识库选用表：能不能取到该系统的档位
  const sets = await sql`select id, code, name, status from thermal_reference_sets`;
  const rows = await sql`
    select r.id, r.thickness_mm, r.k_value, r.calculation_mode, r.recommend_priority
    from thermal_reference_rows r
    where r.calculation_mode = ${modes[0] ?? "EQUIVALENT"} limit 5`;
  add(7, "知识库选用表（档位）", rows.length > 0 && sets.length > 0,
    `参考集 ${sets.length} 个、行 ${rows.length} 条 → ${
      rows.length ? `可参与筛选（示例 K=${rows[0]?.k_value} 厚 ${rows[0]?.thickness_mm}mm）` : "没有档位数据，无法按 K≤目标筛最薄一档"
    }`);

  // ---- 8 产品核对：厚度与 λ 是否一致
  const products = await sql`
    select p.name, p.thermal_conductivity, p.lambda_mode, p.product_category,
           (select count(*) from catalog_product_thickness_specs t where t.product_id = p.id) as thickness_count
    from catalog_products p where p.status = 'ACTIVE'`;
  add(8, "产品核对（厚度/λ）", products.some(p => Number(p.thickness_count) > 0 && p.thermal_conductivity != null),
    products.length === 0 ? "产品表为空"
      : products.map(p => `${p.name} λ=${p.thermal_conductivity ?? "空"} 厚度档=${p.thickness_count}`).join("；"));

  // ---- 9 最低厚度
  const rules = await sql`select count(*)::int c from system_thickness_rules where status = 'PUBLISHED'`;
  add(9, "最低厚度规则", Number(rules[0]?.c) > 0,
    `已发布规则 ${rules[0]?.c} 条 → 源文件备注给出的定值：15/18/50/40mm 尚未入库`);

  // ---- 输出
  console.log("步骤".padEnd(4) + "环节".padEnd(24) + "结果");
  console.log("-".repeat(96));
  for (const step of steps) {
    console.log(`${String(step.no).padEnd(4)}${step.name.padEnd(22)}${step.ok ? "OK  " : "缺  "}${step.detail}`);
  }
  const failed = steps.filter(step => !step.ok);
  console.log(`\n可走通 ${steps.length - failed.length}/${steps.length} 步；断点：${failed.map(step => `第${step.no}步`).join("、") || "无"}`);
  await sql.end();
}

main().catch(error => {
  console.error("走查失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
