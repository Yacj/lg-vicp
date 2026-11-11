/**
 * 全链路实跑：城市 → 建筑类型 → 系统 → 目标 K → 当量/分层 → 推荐 → 对比。
 *
 * 数据全部来自客户源文件：
 * - 档位：plan/atlas_rows.json（解析自 知识库.docx）
 * - 最低厚度 / 页次：系统说明.xlsx 备注列
 * - 传统材料：VICP板与传统保温材料对比表.xlsx
 * - 城市与标准：隔离库（337 城市 / 674 条标准）
 *
 * 用法：node --import tsx scripts/simulate-recommend.ts [城市] [RESIDENTIAL|PUBLIC] [目标K] [系统关键字]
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
  insulationLayer: string | null;
  thicknessMm: number;
  totalResistance: number;
  kValue: number;
};

const argv = process.argv.slice(2);
const CITY = argv[0] ?? "杭州";
const BUILDING = (argv[1] ?? "PUBLIC") as "RESIDENTIAL" | "PUBLIC";
const TARGET_K = Number(argv[2] ?? 0.3);
const SYSTEM_KEY = argv[3] ?? "I型VICP薄抹灰";
const MODE = (argv[4] ?? "EQUIVALENT") as "EQUIVALENT" | "LAYERED";

const line = (text = "") => console.log(text);

/** 罗马数字与 ASCII 混用（Ⅰ/Ⅱ/Ⅲ vs I/II/III）是这两份文件唯一的键冲突，比对前统一 */
const normalizeName = (text: string) =>
  text.replace(/Ⅰ/g, "I").replace(/Ⅱ/g, "II").replace(/Ⅲ/g, "III").replace(/\s/g, "");

async function loadSystemSpec() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile("../plan/热工计算汇总表中按标准当量计算和分层计算系统说明.xlsx");
  const ws = wb.getWorksheet("Sheet1")!;
  const cell = (r: number, c: number) => String(ws.getRow(r).getCell(c).text ?? "").trim();
  const rows: Array<{ parent: string; sub: string; eqPage: string; layerPage: string; note: string }> = [];
  for (let r = 4; r <= ws.rowCount; r++) {
    const parent = cell(r, 2); const sub = cell(r, 3);
    if (!parent && !sub) continue;
    rows.push({ parent, sub, eqPage: cell(r, 5), layerPage: cell(r, 7), note: cell(r, 8) });
  }
  return rows;
}

async function loadCompareTable() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile("../plan/VICP板与传统保温材料对比表.xlsx");
  const ws = wb.worksheets[0]!;
  const rows: Array<{ name: string; lambda: string; code: string; ratio: string; fire: string }> = [];
  for (let r = 3; r <= ws.rowCount; r++) {
    const name = String(ws.getRow(r).getCell(2).text ?? "").trim();
    if (!name) continue;
    rows.push({
      name,
      lambda: String(ws.getRow(r).getCell(3).text ?? "").trim(),
      code: String(ws.getRow(r).getCell(4).text ?? "").trim(),
      ratio: String(ws.getRow(r).getCell(5).text ?? "").trim(),
      fire: String(ws.getRow(r).getCell(6).text ?? "").trim()
    });
  }
  return rows;
}

function minThicknessFromNote(note: string, thinnest: number) {
  const match = note.match(/(\d+(?:\.\d+)?)\s*mm/);
  return match ? Number(match[1]) : thinnest;
}

async function main() {
  const atlas = JSON.parse(readFileSync("../plan/atlas_rows.json", "utf8")) as {
    rows: AtlasRow[]; tableCount: number; codeCount: number; suspicious: unknown[];
  };
  const specs = await loadSystemSpec();

  line("=".repeat(88));
  line(`实跑参数：城市=${CITY} 建筑类型=${BUILDING} 目标 K≤${TARGET_K} 系统「${SYSTEM_KEY}」算法=${MODE}`);
  line("=".repeat(88));

  // ---- 1 城市与标准
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.DATABASE_DB_NAME}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const [city] = await sql`select code, name, province_name, climate_zone_code from regions where name like ${"%" + CITY + "%"} limit 1`;
  const [std] = city ? await sql`select standard_text from region_standard_texts
      where region_id = (select id from regions where code = ${city.code}) and building_type = ${BUILDING} limit 1` : [];
  line(`\n[1] 城市：${city?.code ?? "未命中"}（${city?.province_name ?? "—"}，气候区 ${city?.climate_zone_code ?? "—"}）`);
  line(`[2] ${BUILDING === "PUBLIC" ? "公共" : "居住"}建筑节能标准：${std?.standard_text ?? "缺"}`);

  // ---- 3 系统与算法
  const spec = specs.find(item => normalizeName(item.sub).includes(normalizeName(SYSTEM_KEY)));
  if (!spec) { line(`\n[3] 系统「${SYSTEM_KEY}」在系统说明中未找到`); await sql.end(); return; }
  const pages = MODE === "EQUIVALENT" ? spec.eqPage : spec.layerPage;
  line(`[3] 系统：${spec.parent} → ${spec.sub}`);
  line(`    图集页次：当量 ${spec.eqPage || "无"}｜分层 ${spec.layerPage || "无"} → 本次用 ${MODE}（页次 ${pages || "缺"}）`);
  if (!pages) line("    ⚠ 该分系统没有这套算法的页次：按规则应改用当量页并告知用户");

  // ---- 4 档位筛选
  const rows = atlas.rows.filter(row => normalizeName(row.system) === normalizeName(spec.sub));
  const thinnest = Math.min(...rows.map(row => row.thicknessMm));
  const minThickness = minThicknessFromNote(spec.note, Number.isFinite(thinnest) ? thinnest : 0);
  line(`[4] 档位：该表解析出 ${rows.length} 行 / ${new Set(rows.map(r => r.code)).size} 个构造编号；最低厚度 ${minThickness}mm（${spec.note || "备注无定值→取最薄一档"}）`);
  if (rows.length === 0) { line("    ⚠ 该系统的表尚未解析成功（见可疑清单）"); await sql.end(); return; }

  // ---- 5 推荐：K ≤ 目标 → 去掉低于最低厚度 → 取最薄
  const compliant = rows
    .filter(row => row.kValue <= TARGET_K && row.thicknessMm >= minThickness)
    .sort((a, b) => a.thicknessMm - b.thicknessMm);
  line(`\n[5] 满足 K ≤ ${TARGET_K} 且厚度 ≥ ${minThickness}mm 的档位：${compliant.length} 个`);
  if (compliant.length === 0) {
    const nearest = rows.sort((a, b) => a.kValue - b.kValue)[0];
    line(`    ✗ 无符合项。该表最优档 K=${nearest?.kValue}（${nearest?.thicknessMm}mm），仍高于目标`);
  } else {
    for (const row of compliant.slice(0, 3)) {
      line(`    ${row === compliant[0] ? "★ 推荐" : "  备选"} ${row.code}｜${row.thicknessMm}mm｜K=${row.kValue}｜R=${row.totalResistance}（页次 ${pages}）`);
    }
    const best = compliant[0]!;
    line(`\n    结论：选用 ${best.code}，保温层 ${best.thicknessMm}mm，K=${best.kValue} ≤ ${TARGET_K}，满足「取最薄达标档」`);
  }

  // ---- 6 对比
  if (compliant.length) {
    const compare = await loadCompareTable();
    const best = compliant[0]!;
    line(`\n[6] 与 VICP 同节能标准下的传统材料厚度（基准：VICP ${best.thicknessMm}mm = H1）`);
    for (const row of compare) {
      if (row.ratio === "/") { line(`    ${row.name.padEnd(16)} λ${row.lambda}｜${row.code}｜基准｜防火 ${row.fire}`); continue; }
      const numbers = row.ratio.match(/(\d+(?:\.\d+)?)/g)?.map(Number) ?? [];
      const range = numbers.length >= 2 ? `${(numbers[0]! * best.thicknessMm).toFixed(0)}–${(numbers[1]! * best.thicknessMm).toFixed(0)}mm`
        : numbers.length === 1 ? `${(numbers[0]! * best.thicknessMm).toFixed(0)}mm` : "—";
      line(`    ${row.name.padEnd(16)} λ${row.lambda}｜${row.code}｜${row.ratio} → ${range}｜防火 ${row.fire}`);
    }
    line("    注：传统材料按倍数折算厚度展示，不折算成构造 K（避免改写甲方原始数据）");
  }

  // ---- 7 数据完备度
  line(`\n[7] 解析完备度：${atlas.tableCount} 张表 / ${atlas.codeCount} 个编号，成功 ${new Set(atlas.rows.map(r => r.code)).size} 个，待修 ${atlas.suspicious.length} 个`);
  await sql.end();
}

main().catch(error => {
  console.error("实跑失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
