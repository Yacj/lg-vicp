/**
 * 把知识库解析结果（plan/atlas_rows.json）写入隔离库，让 B 端能看到、推荐走真实链路。
 *
 * 写入顺序（受外键约束）：体系 → 产品系列 → 产品规格 → 构造方案 → 参考集 → 档位行
 * 幂等：所有 upsert 都以业务码为键，重复执行不会产生重复数据。
 *
 * 用法：node --import tsx scripts/seed-atlas.ts [--dry]
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { config } from "dotenv";
import postgres from "postgres";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

type AtlasRow = {
  system: string;
  code: string;
  calculationMode: "EQUIVALENT" | "LAYERED";
  insulationLayer: string | null;
  thicknessMm: number;
  totalResistance: number;
  kValue: number;
};

const normalize = (text: string) =>
  text.replace(/Ⅰ/g, "I").replace(/Ⅱ/g, "II").replace(/Ⅲ/g, "III").replace(/\s/g, "");

/** 系统名 → 业务码（限长 80，去掉汉字以外字符带来的歧义） */
const systemCode = (name: string) => `SYS-${normalize(name).replace(/系统$/, "")}`.slice(0, 80);

async function main() {
  const dry = process.argv.includes("--dry");
  const atlas = JSON.parse(readFileSync("../plan/atlas_rows.json", "utf8")) as { rows: AtlasRow[] };

  // 父系统名与页次来自系统说明
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile("../plan/热工计算汇总表中按标准当量计算和分层计算系统说明.xlsx");
  const ws = wb.getWorksheet("Sheet1")!;
  const cell = (r: number, c: number) => String(ws.getRow(r).getCell(c).text ?? "").trim();
  const specByName = new Map<string, { parent: string; eqPage: string; layerPage: string; note: string }>();
  for (let r = 4; r <= ws.rowCount; r++) {
    const sub = cell(r, 3);
    if (!sub) continue;
    specByName.set(normalize(sub), { parent: cell(r, 2), eqPage: cell(r, 5), layerPage: cell(r, 7), note: cell(r, 8) });
  }

  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.DATABASE_DB_NAME}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });

  const bySystem = new Map<string, AtlasRow[]>();
  for (const row of atlas.rows) {
    const list = bySystem.get(row.system) ?? [];
    list.push(row);
    bySystem.set(row.system, list);
  }

  const stats = { systems: 0, series: 0, specs: 0, schemes: 0, sets: 0, rows: 0 };
  try {
    if (!dry) await sql`begin`;
    for (const [system, rows] of bySystem) {
      const meta = specByName.get(normalize(system));
      const sysCode = systemCode(system);
      const isRoof = system.includes("屋面");
      const systemType = isRoof ? "屋面保温" : "外墙外保温";

      const [sys] = await sql`
        insert into insulation_systems (code, version, name, system_type, status)
        values (${sysCode}, 1, ${system}, ${systemType}, 'PUBLISHED')
        on conflict (code, version) do update set name = excluded.name, system_type = excluded.system_type, updated_at = now()
        returning id`;
      stats.systems += 1;

      const [series] = await sql`
        insert into product_series (code, version, name)
        values (${`SER-${normalize(system)}`.slice(0, 80)}, 1, ${system})
        on conflict (code, version) do update set name = excluded.name, updated_at = now()
        returning id`;
      stats.series += 1;

      // 每个厚度一个产品规格（同体系下厚度唯一）
      const thicknesses = [...new Set(rows.map(row => row.thicknessMm))].sort((a, b) => a - b);
      const specIdByThickness = new Map<number, string>();
      for (const thickness of thicknesses) {
        const specCode = `${sysCode}-T${String(thickness).replace(".", "p")}`.slice(0, 80);
        const [spec] = await sql`
          insert into product_specs (series_id, spec_code, thickness_mm, version, status)
          values (${series!.id}, ${specCode}, ${thickness}, 1, 'PUBLISHED')
          on conflict (series_id, spec_code, version) do update set thickness_mm = excluded.thickness_mm, updated_at = now()
          returning id`;
        specIdByThickness.set(thickness, spec!.id as string);
        stats.specs += 1;
      }

      // 每个构造编号一个方案
      const codes = [...new Set(rows.map(row => row.code))];
      const schemeIdByCode = new Map<string, string>();
      for (const code of codes) {
        const [scheme] = await sql`
          insert into construction_schemes (system_id, scheme_code, name, substrate_material, version, status)
          values (${sys!.id}, ${code}, ${code}, '未标注', 1, 'PUBLISHED')
          on conflict (system_id, scheme_code, version) do update set name = excluded.name, system_id = excluded.system_id, updated_at = now()
          returning id`;
        schemeIdByCode.set(code, scheme!.id as string);
        stats.schemes += 1;
      }

      // 每个算法一张参考集（文档里当量/分层是两张表，页次不同）
      const modes = [...new Set(rows.map(row => row.calculationMode))];
      for (const mode of modes) {
        const setCode = `ATLAS-${normalize(system)}-${mode}`.slice(0, 80);
        const pageLabel = mode === "EQUIVALENT" ? meta?.eqPage : meta?.layerPage;
        const [set] = await sql`
          insert into thermal_reference_sets (code, version, name, description, calculation_mode, status, published_at, published_by_id)
          values (${setCode}, 1, ${system}, ${`${meta?.parent ?? ""}｜页次 ${pageLabel || "未标注"}`}, ${mode}, 'PUBLISHED', now(), null)
          on conflict (code, version) do update set name = excluded.name, description = excluded.description,
            calculation_mode = excluded.calculation_mode, status = 'PUBLISHED', updated_at = now()
          returning id`;
        stats.sets += 1;

        for (const row of rows.filter(item => item.calculationMode === mode)) {
          const specId = specIdByThickness.get(row.thicknessMm);
          const schemeId = schemeIdByCode.get(row.code);
          if (!specId || !schemeId) continue;
          await sql`
            insert into thermal_reference_rows (set_id, scheme_id, product_spec_id, thickness_mm,
              product_thermal_resistance, total_thermal_resistance, k_value,
              raw_thickness, raw_product_resistance, raw_total_resistance, raw_k_value,
              calculation_mode, source_page_label, evidence_source, evidence_ref, sort_order)
            values (${set!.id}, ${schemeId}, ${specId}, ${row.thicknessMm},
              ${row.totalResistance}, ${row.totalResistance}, ${row.kValue},
              ${String(row.thicknessMm)}, ${String(row.totalResistance)}, ${String(row.totalResistance)}, ${String(row.kValue)},
              ${mode}, ${pageLabel || null}, ${"知识库.docx 选用表"}, ${`${system} ${row.code}`}, ${Math.round(row.thicknessMm)})
            on conflict (set_id, scheme_id, product_spec_id, thickness_mm, coalesce(calculation_mode, ''))
            do update set k_value = excluded.k_value, total_thermal_resistance = excluded.total_thermal_resistance,
              product_thermal_resistance = excluded.product_thermal_resistance, updated_at = now()`;
          stats.rows += 1;
        }
      }
    }
    if (!dry) await sql`commit`;
    console.log(`${dry ? "[dry] " : ""}写入完成:`, JSON.stringify(stats));
  } catch (error) {
    if (!dry) await sql`rollback`.catch(() => {});
    throw error;
  } finally {
    await sql.end();
  }
}

main().catch(error => {
  console.error("失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
