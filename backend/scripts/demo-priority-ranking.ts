/**
 * 文档级推荐配置（当量/分层 + 优先推荐）落库 + 排序效果对比。
 *
 * 做的事：
 * 1. 把知识库解析出的 30 张选用表写入 thermal_reference_sets（code=表名归一化，配置口径与优先级）；
 * 2. 场景 A：所有优先级为空 → 只看"最薄达标"；
 * 3. 场景 B：给 3 个薄抹灰型别设不同优先级（Ⅲ型 10 / Ⅱ型 5 / Ⅰ型 0）→ 推荐结果改变；
 * 4. 打印两张表，证明"数字越大越推荐"确实压过"更薄"。
 *
 * 用法：node --import tsx scripts/demo-priority-ranking.ts
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { config } from "dotenv";
import postgres from "postgres";

config({ quiet: true });
config({ path: ".env.dev", quiet: true });

type AtlasRow = { system: string; code: string; thicknessMm: number; kValue: number };
const TARGET_K = 0.3;
const BUILDING = "PUBLIC";

const normalize = (text: string) =>
  text.replace(/Ⅰ/g, "I").replace(/Ⅱ/g, "II").replace(/Ⅲ/g, "III").replace(/\s|系统/g, "");

async function main() {
  const atlas = JSON.parse(readFileSync("../plan/atlas_rows.json", "utf8")) as { rows: AtlasRow[] };
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile("../plan/热工计算汇总表中按标准当量计算和分层计算系统说明.xlsx");
  const ws = wb.getWorksheet("Sheet1")!;
  const cell = (r: number, c: number) => String(ws.getRow(r).getCell(c).text ?? "").trim();
  const spec: Array<{ parent: string; sub: string; eqPage: string; note: string }> = [];
  for (let r = 4; r <= ws.rowCount; r++) {
    const parent = cell(r, 2); const sub = cell(r, 3);
    if (!parent && !sub) continue;
    spec.push({ parent, sub, eqPage: cell(r, 5), note: cell(r, 8) });
  }

  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.DATABASE_DB_NAME}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });

  // ---- 1 写入 30 张选用表（幂等：按 code 更新配置）
  let written = 0;
  for (const item of spec) {
    if (!atlas.rows.some(row => normalize(row.system) === normalize(item.sub))) continue;
    const code = `ATLAS-${normalize(item.sub)}`.slice(0, 80);
    await sql`
      insert into thermal_reference_sets (code, version, name, description, calculation_mode, status)
      values (${code}, 1, ${item.sub}, ${item.parent}, 'EQUIVALENT', 'DRAFT')
      on conflict (code, version) do update set name = excluded.name, description = excluded.description, updated_at = now()`;
    written += 1;
  }
  console.log(`已写入/更新选用表 ${written} 张（calculation_mode=EQUIVALENT）\n`);

  // ---- 2 排序：优先级降序 → 厚度升序（与 keepThinnestCompliant 一致）
  type Candidate = { system: string; code: string; thicknessMm: number; kValue: number; priority: number | null };
  const buildCandidates = async (systems: string[]): Promise<Candidate[]> => {
    const normalized = systems.map(normalize);
    const rows = atlas.rows.filter(row => normalized.includes(normalize(row.system)));
    const configs = await sql`
      select code, recommend_priority from thermal_reference_sets where code = any(${sql.array(systems.map(s => `ATLAS-${normalize(s)}`.slice(0, 80)))})`;
    const priorityMap = new Map<string, number | null>(configs.map(row => [String(row.code).replace("ATLAS-", ""), row.recommend_priority as number | null]));
    return rows
      .filter(row => row.kValue <= TARGET_K)
      .map(row => ({
        system: row.system,
        code: row.code,
        thicknessMm: row.thicknessMm,
        kValue: row.kValue,
        priority: priorityMap.get(normalize(row.system)) ?? null
      }));
  };

  const rank = (list: Candidate[]) => [...list].sort((a, b) => {
    if (a.priority == null && b.priority != null) return 1;
    if (a.priority != null && b.priority == null) return -1;
    if (a.priority != null && b.priority != null && a.priority !== b.priority) return b.priority - a.priority;
    if (a.thicknessMm !== b.thicknessMm) return a.thicknessMm - b.thicknessMm;
    return a.code.localeCompare(b.code);
  });

  const thin = ["I型VICP薄抹灰外保温系统", "II型VICP薄抹灰外保温系统", "III型VICP薄抹灰外保温系统"];

  // ---- 3 场景 A：未配置优先级
  await sql`update thermal_reference_sets set recommend_priority = null where code like 'ATLAS-%'`;
  const thinNorm = thin.map(normalize);
  const before = rank(await buildCandidates(thin));
  console.log(`【A｜未配置优先推荐】用户只说「VICP 薄抹灰」，K≤${TARGET_K}，共 ${before.length} 个达标档`);
  for (const item of before.slice(0, 3)) {
    console.log(`   ${item.system.padEnd(28)} ${item.code}｜${item.thicknessMm}mm｜K=${item.kValue}｜优先级=${item.priority ?? "—"}`);
  }

  // ---- 4 场景 B：按甲方口径配优先级（数字越大越推荐）
  const priorityConfig: Record<string, number> = {
    [`ATLAS-${normalize(thin[2]!)}`]: 10,   // Ⅲ型 最推荐
    [`ATLAS-${normalize(thin[1]!)}`]: 5,
    [`ATLAS-${normalize(thin[0]!)}`]: 0
  };
  for (const [code, priority] of Object.entries(priorityConfig)) {
    await sql`update thermal_reference_sets set recommend_priority = ${priority}, updated_at = now() where code = ${code}`;
  }
  const after = rank(await buildCandidates(thin));
  console.log(`\n【B｜配置优先推荐（Ⅲ型=10 / Ⅱ型=5 / Ⅰ型=0）】共 ${after.length} 个达标档`);
  for (const item of after.slice(0, 3)) {
    console.log(`   ${item.system.padEnd(28)} ${item.code}｜${item.thicknessMm}mm｜K=${item.kValue}｜优先级=${item.priority ?? "—"}`);
  }

  console.log(`\n结论：A 的首选是 ${before[0]?.system} / ${before[0]?.thicknessMm}mm；B 的首选变为 ${after[0]?.system} / ${after[0]?.thicknessMm}mm`);
  console.log(`     即使 B 的首选更厚（${after[0]?.thicknessMm}mm vs ${before[0]?.thicknessMm}mm），优先级仍压过厚度——符合「数字越大越推荐」`);

  const summary = await sql`
    select count(*) filter (where recommend_priority is not null) as configured,
           count(*) as total
    from thermal_reference_sets where code like 'ATLAS-%'`;
  console.log(`\n库内选用表：${summary[0]?.total} 张，其中已配置优先推荐 ${summary[0]?.configured} 张`);
  await sql.end();
}

main().catch(error => {
  console.error("失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
