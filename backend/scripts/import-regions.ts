/**
 * 甲方城市与标准 Excel 导入（默认 dry-run，不写库）。
 *
 * 用法：
 *   node --import tsx scripts/import-regions.ts                 # 只解析并打印统计/错误，不写库
 *   node --import tsx scripts/import-regions.ts --apply          # 写入 DRAFT（需人工审核发布）
 *   node --import tsx scripts/import-regions.ts --apply --publish # 写入并直接发布（仅限隔离/开发库）
 *   node --import tsx scripts/import-regions.ts --db-name=xxx    # 指定目标库（覆盖 .env.dev）
 *
 * 约束：
 * - 生产库必须先设置 ALLOW_PROD_DB_MIGRATION=1 才允许写（与迁移同一道保护）；
 * - 幂等：以 regions.source_no 为准 upsert，重复执行不会产生重复城市；
 * - 有任何行级错误仍然写入合格行，但退出码为 1，避免「有错误却看起来成功」。
 */
import path from "node:path";
import ExcelJS from "exceljs";
import postgres from "postgres";
import { config } from "dotenv";
import { parseRegionWorkbooks } from "../src/modules/geo/region-import.parser.js";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const publish = argv.includes("--publish");
const dbNameArg = argv.find(arg => arg.startsWith("--db-name="))?.split("=")[1];
const thermalPath = argv.find(arg => arg.startsWith("--thermal="))?.split("=")[1] ?? "../plan/全国地级市热工分区表.xlsx";
const standardPath = argv.find(arg => arg.startsWith("--standard="))?.split("=")[1] ?? "../plan/全国地级市建筑节能标准汇总表.xlsx";

const PROTECTED = new Set(["lg_vicp_backend", "lg_vicp_backend_before_20261013", "lg_vicp_backend_migrate", "vicp_uat_cfg"]);

async function main() {
  const thermal = new ExcelJS.Workbook();
  await thermal.xlsx.readFile(path.resolve(thermalPath));
  const standard = new ExcelJS.Workbook();
  await standard.xlsx.readFile(path.resolve(standardPath));

  const result = parseRegionWorkbooks(thermal, standard);
  console.log(`解析完成：城市表数据行 ${result.stats.thermalRows}，标准表行 ${result.stats.standardRows}，可导入 ${result.stats.imported}`);
  console.log(`气候区（${result.stats.climateZones.length}）：${result.stats.climateZones.map(zone => `${zone.code}=${zone.name}`).join(" ")}`);
  if (result.errors.length) {
    console.log(`行级问题 ${result.errors.length} 条：`);
    for (const error of result.errors.slice(0, 20)) console.log(`  [${error.code}] ${error.sheetName}#${error.rowNumber} ${error.message}`);
    if (result.errors.length > 20) console.log(`  ……其余 ${result.errors.length - 20} 条省略`);
  } else {
    console.log("行级问题：0");
  }

  const withStandards = result.rows.filter(row => row.standards.RESIDENTIAL || row.standards.PUBLIC).length;
  console.log(`带节能标准文本的城市：${withStandards}/${result.rows.length}`);
  console.log("样例：", JSON.stringify(result.rows[0], null, 1));

  if (!apply) {
    console.log("dry-run：未写库。加 --apply 才会写入。");
    process.exit(result.errors.length ? 1 : 0);
  }

  const dbName = dbNameArg ?? process.env.DATABASE_DB_NAME ?? "vicp_v1_dev_20261103";
  if (PROTECTED.has(dbName) && process.env.ALLOW_PROD_DB_MIGRATION !== "1") {
    console.error(`已拒绝：目标是生产库 ${dbName}。确需写入请显式设置 ALLOW_PROD_DB_MIGRATION=1。`);
    process.exit(1);
  }
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${dbName}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  console.log(`写入目标：${url.hostname}:${url.port || 5432}/${dbName}（${publish ? "直接发布" : "DRAFT"}）`);

  const status = publish ? "PUBLISHED" : "DRAFT";
  try {
    await sql.begin(async tx => {
      for (const zone of result.stats.climateZones) {
        await tx`
          insert into climate_zones (code, name, level_one_name, status, published_at)
          values (${zone.code}, ${zone.name}, ${zone.levelOneName}, ${status}, ${publish ? new Date() : null})
          on conflict (code) do update set name = excluded.name, level_one_name = excluded.level_one_name, updated_at = now()`;
      }
      for (const row of result.rows) {
        const [region] = await tx`
          insert into regions (code, source_no, name, short_name, level, province_name, climate_zone_code,
            zone_level_one, zone_level_two, mapping_note, status, published_at, evidence_source)
          values (${row.code}, ${row.sourceNo}, ${row.name}, ${row.shortName}, 'CITY', ${row.provinceName}, ${row.climateZoneCode},
            ${row.zoneLevelOne}, ${row.zoneLevelTwo}, ${row.mappingNote}, ${status}, ${publish ? new Date() : null},
            '全国地级市热工分区表')
          on conflict (code) do update set
            source_no = excluded.source_no, name = excluded.name, short_name = excluded.short_name,
            province_name = excluded.province_name, climate_zone_code = excluded.climate_zone_code,
            zone_level_one = excluded.zone_level_one, zone_level_two = excluded.zone_level_two,
            mapping_note = excluded.mapping_note, updated_at = now()
          returning id`;
        const texts: Array<[string, string | null]> = [["RESIDENTIAL", row.standards.RESIDENTIAL], ["PUBLIC", row.standards.PUBLIC]];
        for (const [buildingType, text] of texts) {
          if (!text) continue;
          await tx`
            insert into region_standard_texts (region_id, building_type, standard_text, status, published_at, evidence_source, evidence_ref)
            values (${region!.id}, ${buildingType}, ${text}, ${status}, ${publish ? new Date() : null},
              '全国地级市建筑节能标准汇总表', ${`序号 ${row.sourceNo}`})
            on conflict (region_id, building_type) do update set standard_text = excluded.standard_text, updated_at = now()`;
        }
      }
    });
    const [{ regions }] = await sql`select count(*)::int regions from regions`;
    const [{ texts }] = await sql`select count(*)::int texts from region_standard_texts`;
    const [{ zones }] = await sql`select count(*)::int zones from climate_zones`;
    console.log(`写入完成：regions=${regions}，region_standard_texts=${texts}，climate_zones=${zones}`);
  } finally {
    await sql.end();
  }
  process.exit(result.errors.length ? 1 : 0);
}

main().catch(error => {
  console.error("导入失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
