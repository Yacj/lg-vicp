import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { cellText, deriveShortName, parseRegionWorkbooks } from "./region-import.parser.js";

/** 构造与甲方同构的最小工作簿，避免单测依赖 plan/ 下的真实文件 */
function workbookWith(rows: unknown[][], sheetName = "地级市热工分区", headerOffset = 0): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  for (let i = 0; i < headerOffset; i += 1) sheet.addRow([]);
  rows.forEach(row => sheet.addRow(row));
  return workbook;
}

const thermalHeader = ["序号", "省份", "地级市/地区/州", "热工分区代码", "一级分区", "二级分区", "数据来源"];
const standardHeader = ["序号", "省份", "地级市/地区/州", "热工分区代码", "一级分区", "居住建筑节能标准", "公共建筑节能标准"];

describe("单元格取值", () => {
  it("富文本、公式、超链接、数字都能取成纯文本", () => {
    expect(cellText({ richText: [{ text: "DB11/891-" }, { text: "2020" }] } as ExcelJS.CellValue)).toBe("DB11/891-2020");
    expect(cellText({ formula: "A1", result: 25 } as ExcelJS.CellValue)).toBe("25");
    expect(cellText(12 as ExcelJS.CellValue)).toBe("12");
    expect(cellText(null)).toBe("");
  });

  it("短名只剥常见后缀，不剥自治州", () => {
    expect(deriveShortName("杭州市")).toBe("杭州");
    expect(deriveShortName("大兴安岭地区")).toBe("大兴安岭");
    expect(deriveShortName("兴安盟")).toBe("兴安");
    expect(deriveShortName("黔西南布依族苗族自治州")).toBe("黔西南布依族苗族自治州");
  });
});

describe("城市与标准表解析", () => {
  it("正常两行：编码、短名、气候区、两份标准文本都对上", () => {
    const thermal = workbookWith([
      thermalHeader,
      [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", "表A.0.1直接列出"],
      [2, "辽宁", "朝阳市", "2A", "寒冷地区", "寒冷A区", "按地理位置就近确定"]
    ]);
    const standard = workbookWith([
      standardHeader,
      [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "DB33/1015 居住标准", "GB 50189 公共标准"],
      [2, "辽宁", "朝阳市", "2A", "寒冷地区", "DB21 居住标准", "GB 50189 公共标准"]
    ]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      sourceNo: 1,
      code: "浙江-杭州市",
      shortName: "杭州",
      climateZoneCode: "3A",
      zoneLevelOne: "夏热冬冷地区",
      mappingNote: "表A.0.1直接列出",
      standards: { RESIDENTIAL: "DB33/1015 居住标准", PUBLIC: "GB 50189 公共标准" }
    });
    expect(result.stats.climateZones.map(zone => zone.code)).toEqual(["2A", "3A"]);
  });

  it("表头不在第一行（前面有标题/说明）也能定位，不写死列号", () => {
    const thermal = workbookWith([
      thermalHeader,
      [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", "表A.0.1直接列出"]
    ], "地级市热工分区", 3);
    const standard = workbookWith([
      standardHeader,
      [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "居住", "公共"]
    ], "地级市热工分区", 2);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.code).toBe("浙江-杭州市");
  });

  it("分区代码不合法时该行进错误清单，不静默跳过", () => {
    const thermal = workbookWith([thermalHeader, [1, "浙江", "杭州市", "9Z", "夏热冬冷地区", "夏热冬冷A区", ""]]);
    const standard = workbookWith([standardHeader, [1, "浙江", "杭州市", "9Z", "夏热冬冷地区", "居住", "公共"]]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.rows).toHaveLength(0);
    expect(result.errors.map(error => error.code)).toContain("CLIMATE_ZONE_INVALID");
  });

  it("同省份同名重复城市被拦下（编码唯一）", () => {
    const thermal = workbookWith([
      thermalHeader,
      [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", ""],
      [2, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", ""]
    ]);
    const standard = workbookWith([standardHeader, [1, "浙江", "杭州市", "3A", "x", "居住", "公共"], [2, "浙江", "杭州市", "3A", "x", "居住", "公共"]]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.rows).toHaveLength(1);
    expect(result.errors.map(error => error.code)).toContain("DUPLICATE_CODE");
    expect(result.stats.duplicateCodes).toEqual(["浙江-杭州市"]);
  });

  it("两表按序号连接；城市名不一致时报错，避免张冠李戴", () => {
    const thermal = workbookWith([thermalHeader, [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", ""]]);
    const standard = workbookWith([standardHeader, [1, "辽宁", "朝阳市", "2A", "寒冷地区", "居住", "公共"]]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.errors.map(error => error.code)).toContain("STANDARD_ROW_MISMATCH");
    // 仍然导入城市行，但标准文本按序号挂错了会被上面拦下，这里只断言有错误记录
    expect(result.rows).toHaveLength(1);
  });

  it("标准表缺行时提示人工补录，不伪造文本", () => {
    const thermal = workbookWith([thermalHeader, [1, "浙江", "杭州市", "3A", "夏热冬冷地区", "夏热冬冷A区", ""], [2, "浙江", "宁波市", "3A", "夏热冬冷地区", "夏热冬冷A区", ""]]);
    const standard = workbookWith([standardHeader, [1, "浙江", "杭州市", "3A", "x", "居住", "公共"]]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.errors.map(error => error.code)).toContain("STANDARD_ROW_MISSING");
    expect(result.rows.find(row => row.name === "宁波市")?.standards).toEqual({ RESIDENTIAL: null, PUBLIC: null });
  });

  it("找不到表头时明确失败，不把统计页当城市页", () => {
    const thermal = workbookWith([["一级分区", "二级分区", "城镇数量"], ["严寒地区", "严寒A区", 27]]);
    const standard = workbookWith([standardHeader]);
    const result = parseRegionWorkbooks(thermal, standard);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0]?.code).toBe("SHEET_MISSING");
  });
});
