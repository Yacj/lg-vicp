/**
 * 把甲方两份 Excel 解析结果生成幂等 SQL（用于线上导入，不需要在服务器装 tsx）。
 * 用法：node --import tsx scripts/gen-region-import-sql.ts > ../plan/ops/2026-11-04_import_regions.sql
 */
import ExcelJS from "exceljs";
import { parseRegionWorkbooks } from "../src/modules/geo/region-import.parser.js";

const q = (value: string | null | undefined) =>
  value === null || value === undefined ? "null" : `'${value.replace(/'/g, "''")}'`;

const thermal = new ExcelJS.Workbook();
await thermal.xlsx.readFile("../plan/全国地级市热工分区表.xlsx");
const standard = new ExcelJS.Workbook();
await standard.xlsx.readFile("../plan/全国地级市建筑节能标准汇总表.xlsx");
const result = parseRegionWorkbooks(thermal, standard);

if (result.errors.length) {
  console.error(`解析存在 ${result.errors.length} 条问题，已中止生成`);
  process.exit(1);
}
if (result.rows.length !== 337) {
  console.error(`预期 337 行，实际 ${result.rows.length}，已中止`);
  process.exit(1);
}

const out: string[] = [];
out.push("-- 线上导入：337 城市 + 674 条节能标准文本 + 11 气候区（幂等，可重复执行）");
out.push("-- 数据来源：plan/全国地级市热工分区表.xlsx + 全国地级市建筑节能标准汇总表.xlsx");
out.push("\\set ON_ERROR_STOP on");
out.push("begin;");
out.push("");
out.push("-- ① 气候区（按 code upsert）");
out.push("insert into climate_zones (code, name, level_one_name, status, published_at) values");
out.push(result.stats.climateZones
  .map(zone => `  (${q(zone.code)}, ${q(zone.name)}, ${q(zone.levelOneName)}, 'PUBLISHED', now())`)
  .join(",\n"));
out.push("on conflict (code) do update set name = excluded.name, level_one_name = excluded.level_one_name, updated_at = now();");
out.push("");
out.push("-- ② 城市（按 code upsert；source_no 用于溯源与幂等）");
out.push("insert into regions (code, source_no, name, short_name, level, province_name, climate_zone_code,");
out.push("  zone_level_one, zone_level_two, mapping_note, status, published_at, evidence_source) values");
out.push(result.rows
  .map(row => `  (${q(row.code)}, ${row.sourceNo}, ${q(row.name)}, ${q(row.shortName)}, 'CITY', ${q(row.provinceName)}, ${q(row.climateZoneCode)}, ${q(row.zoneLevelOne)}, ${q(row.zoneLevelTwo)}, ${q(row.mappingNote)}, 'PUBLISHED', now(), '全国地级市热工分区表')`)
  .join(",\n"));
out.push(`on conflict (code) do update set
  source_no = excluded.source_no, name = excluded.name, short_name = excluded.short_name,
  province_name = excluded.province_name, climate_zone_code = excluded.climate_zone_code,
  zone_level_one = excluded.zone_level_one, zone_level_two = excluded.zone_level_two,
  mapping_note = excluded.mapping_note, updated_at = now();`);
out.push("");
out.push("-- ③ 节能标准文本（居住/公共各一条，按 region+building_type upsert）");
const textRows: string[] = [];
for (const row of result.rows) {
  for (const [buildingType, text] of [["RESIDENTIAL", row.standards.RESIDENTIAL], ["PUBLIC", row.standards.PUBLIC]] as const) {
    if (!text) continue;
    textRows.push(`  ((select id from regions where code = ${q(row.code)}), '${buildingType}', ${q(text)}, 'PUBLISHED', now(), '全国地级市建筑节能标准汇总表', ${q(`序号 ${row.sourceNo}`)})`);
  }
}
out.push("insert into region_standard_texts (region_id, building_type, standard_text, status, published_at, evidence_source, evidence_ref) values");
out.push(textRows.join(",\n"));
out.push(`on conflict (region_id, building_type) do update set
  standard_text = excluded.standard_text, updated_at = now();`);
out.push("");
out.push("commit;");
out.push("");
out.push("\\echo '--- 导入结果 ---'");
out.push("select (select count(*) from regions) as regions,");
out.push("       (select count(*) from region_standard_texts) as standard_texts,");
out.push("       (select count(*) from climate_zones) as climate_zones,");
out.push("       (select count(*) from regions where status = 'PUBLISHED') as published;");
out.push("select code, name, climate_zone_code from regions order by source_no limit 3;");

console.log(out.join("\n"));
console.error(`生成完成：城市 ${result.rows.length}，标准文本 ${textRows.length}，气候区 ${result.stats.climateZones.length}`);
