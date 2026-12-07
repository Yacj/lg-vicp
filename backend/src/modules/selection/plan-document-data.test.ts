import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 对照 plan 文件夹里的甲方表，核对气候分区、地级市节能标准和传统材料对比是否还是这些口径。
 * 只读文件，不连数据库，也不把厚度倍数当成构造 K。
 */
const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../package.json"));
const ExcelJS = require("exceljs") as typeof import("exceljs");
const planDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../plan");

function cellText(cell: { text?: string; value?: unknown } | undefined) {
  return String(cell?.text || cell?.value || "").replace(/\s+/g, " ").trim();
}

async function sheetRows(file: string, sheetName?: string) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path.join(planDir, file));
  const sheet = sheetName ? workbook.getWorksheet(sheetName) : workbook.worksheets[0];
  if (!sheet) throw new Error(`缺少工作表 ${sheetName ?? ""}`);
  const rows: string[][] = [];
  sheet.eachRow(row => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => { values[col] = cellText(cell); });
    rows.push(values);
  });
  return rows;
}

function findCity(rows: string[][], city: string) {
  return rows.find(row => row[3] === city);
}

describe("plan 文档数据口径", () => {
  it("地级市热工分区是 337 条，杭州市为夏热冬冷 3A，不和 479 城镇汇总混用", async () => {
    const rows = await sheetRows("全国地级市热工分区表.xlsx", "地级市热工分区");
    const cities = rows.filter(row => row[1] && row[1] !== "序号");
    expect(cities).toHaveLength(337);
    expect(findCity(rows, "杭州市")).toMatchObject({ 2: "浙江", 3: "杭州市", 4: "3A", 5: "夏热冬冷地区", 6: "夏热冬冷A区" });
    expect(findCity(rows, "哈尔滨市")?.[5]).toBe("严寒地区");
    expect(findCity(rows, "广州市")?.[5]).toBe("夏热冬暖地区");
    expect(findCity(rows, "北京市")?.[5]).toBe("寒冷地区");
    const summary = await sheetRows("全国地级市热工分区表.xlsx", "分区统计汇总");
    const subZones = new Map<string, number>();
    for (const row of summary) {
      const sub = row[2] ?? "";
      const count = Number(row[3] || 0);
      if (/区$/.test(sub) && Number.isFinite(count) && count > 0) subZones.set(sub, count);
    }
    const zoneTotal = [...subZones.values()].reduce((sum, count) => sum + count, 0);
    expect([...subZones.keys()]).toEqual(expect.arrayContaining(["严寒A区", "寒冷B区", "夏热冬冷A区", "夏热冬暖B区"]));
    expect(zoneTotal).toBe(479);
    expect(zoneTotal).not.toBe(cities.length);
  });

  it("杭州节能标准只给出标准名称，表内不直接给出可自动采用的 K 限值", async () => {
    const rows = await sheetRows("全国地级市建筑节能标准汇总表.xlsx");
    const hangzhou = findCity(rows, "杭州市");
    expect(hangzhou?.[4]).toBe("3A");
    expect(hangzhou?.[6]).toContain("DB33/1015-2021");
    expect(hangzhou?.[7]).toContain("GB 50189");
    expect(hangzhou?.[6]).not.toMatch(/传热系数/);
    expect(hangzhou?.[7]).not.toMatch(/\b0\.\d+\b/);
  });

  it("传统材料对比表按导热系数、厚度比值和防火等级列出，比值不是构造 K", async () => {
    const rows = await sheetRows("VICP板与传统保温材料对比表.xlsx", "Sheet1");
    expect(rows[1]?.slice(1, 7)).toEqual([
      "序号",
      "材料名称",
      "导热系数W/(m・K)",
      "材料厚度代号",
      "同一节能标准下所用材料厚度比值",
      "防火等级"
    ]);
    const rockwool = rows.find(row => row[2] === "岩棉板");
    expect(rockwool?.[3]).toBe("≤0.04");
    expect(rockwool?.[5]).toContain("H1");
    expect(rockwool?.[6]).toBe("A2");
    expect(rockwool?.[5]).not.toMatch(/传热系数|W\/\(m²/);
  });

  it("当量分层说明表里，没有分层页次的体系必须能识别出来", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(planDir, "热工计算汇总表中按标准当量计算和分层计算系统说明.xlsx"));
    const sheet = workbook.worksheets[0]!;
    const equivalentOnly: string[] = [];
    sheet.eachRow((row, index) => {
      if (index < 4) return;
      const name = cellText(row.getCell(3)) || cellText(row.getCell(2));
      const equivalent = cellText(row.getCell(4));
      const layered = cellText(row.getCell(6));
      if (!name || equivalent !== "当量计算") return;
      if (layered === "/" || layered === "") equivalentOnly.push(name);
    });
    /**
     * 2026-11-30 修正：汇总表把加气的分层页次（94/95/96）错填到了预制夹心行。
     * 现在已改回——加气有分层（94~96），预制夹心没有（只有 59/60/61 当量页）。
     */
    expect(equivalentOnly).toEqual(expect.arrayContaining([
      "Ⅰ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
      "Ⅰ型超低能耗建筑用VICP薄抹灰外保温系统",
      "Ⅰ型VICP预制混凝土保温外墙板",
      "Ⅰ型VICP预制混凝土夹心外墙板",
      "VICP金属面夹心板系统"
    ]));
    expect(equivalentOnly).not.toContain("Ⅰ型VICP薄抹灰外保温系统");
    expect(equivalentOnly).not.toContain("Ⅰ型VICP复合加气混凝土板墙体系统");
  });
});
