/**
 * 甲方城市与标准 Excel 解析（纯函数，输入 Buffer，不碰数据库）。
 *
 * 两份表已核对为 337 行逐行对齐（省份、城市、分区代码 0 处不一致），
 * 因此以「序号」为连接键，不做名称模糊匹配——模糊匹配会掩盖甲方的录入错误。
 *
 * 解析原则：
 * - 原值优先：城市名、标准文本一律保留原文，只做 trim 与不可见字符清理；
 * - 逐行校验：任何一行不合格都进 errors，不静默跳过、不自动修正；
 * - richText 单元格统一拍平成纯文本（体系说明表与对比表存在富文本单元格）。
 */
import ExcelJS from "exceljs";

export type RegionImportRow = {
  sourceNo: number;
  provinceName: string;
  name: string;
  /** 匹配用的短名：仅剥离「市/地区/盟/林区」，自治州等长名保持原样，等待人工补别名 */
  shortName: string;
  code: string;
  climateZoneCode: string;
  zoneLevelOne: string;
  zoneLevelTwo: string;
  mappingNote: string;
  standards: { RESIDENTIAL: string | null; PUBLIC: string | null };
};

export type RegionImportError = {
  sheetName: string;
  rowNumber: number;
  code: string;
  message: string;
};

export type RegionImportResult = {
  rows: RegionImportRow[];
  errors: RegionImportError[];
  stats: {
    thermalRows: number;
    standardRows: number;
    imported: number;
    duplicateCodes: string[];
    climateZones: Array<{ code: string; name: string; levelOneName: string }>;
  };
};

const CLIMATE_ZONE_PATTERN = /^[1-5][A-D]$/;
const MAX_CODE_LENGTH = 64;

/** 富文本 / 公式 / 超链接单元格统一取纯文本；数字转字符串但保留原样 */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.replace(/\u00a0/g, " ").trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map(part => part.text ?? "").join("").trim();
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("hyperlink" in value) return cellText(value.text as ExcelJS.CellValue);
  }
  return "";
}

/**
 * 短名派生：只剥离最常见的行政后缀。
 * 不剥「自治州/自治区」——「黔西南布依族苗族自治州」剥完会变成半截民族名，
 * 反而更难匹配；这类长名应由人工维护别名。
 */
export function deriveShortName(name: string): string {
  return name.replace(/(地区|林区|市|盟)$/u, "").trim() || name;
}

export function buildRegionCode(provinceName: string, name: string): string {
  return `${provinceName}-${name}`;
}

const HEADER_ALIASES = {
  no: ["序号"],
  province: ["省份", "省"],
  city: ["地级市/地区/州", "地级市", "城市", "市"],
  zone: ["热工分区代码", "分区代码"],
  levelOne: ["一级分区"],
  levelTwo: ["二级分区"],
  source: ["数据来源"],
  residential: ["居住建筑节能标准", "居住建筑标准"],
  public: ["公共建筑节能标准", "公共建筑标准"]
} as const;

type ColumnMap = Record<keyof typeof HEADER_ALIASES, number>;

/** 按表头文字定位列，不写死列号——甲方调列顺序时不会整表错位 */
function locateColumns(worksheet: ExcelJS.Worksheet): { map: ColumnMap | null; headerRow: number; problems: string[] } {
  for (let rowNumber = 1; rowNumber <= Math.min(5, worksheet.rowCount); rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const texts: string[] = [];
    for (let column = 1; column <= worksheet.columnCount; column += 1) texts.push(cellText(row.getCell(column).value).replace(/\s+/g, ""));
    const found: Partial<ColumnMap> = {};
    for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<[keyof ColumnMap, readonly string[]]>) {
      const index = texts.findIndex(text => aliases.some(alias => text === alias.replace(/\s+/g, "")));
      if (index >= 0) found[key] = index + 1;
    }
    const required: Array<keyof ColumnMap> = ["no", "province", "city", "zone", "levelOne"];
    const missing = required.filter(key => !found[key]);
    if (missing.length === 0) {
      return { map: { residential: 0, public: 0, levelTwo: 0, source: 0, ...found } as ColumnMap, headerRow: rowNumber, problems: [] };
    }
  }
  return { map: null, headerRow: 0, problems: ["未找到包含 序号/省份/地级市/热工分区代码/一级分区 的表头行"] };
}

/** 按表头定位工作表：同名文件里常有「分区统计汇总」「编制说明」等页，不能靠名称猜 */
function pickSheet(workbook: ExcelJS.Workbook): { sheet: ExcelJS.Worksheet; columns: ReturnType<typeof locateColumns> } | null {
  const score = (name: string) => (/地级市/.test(name) ? 2 : /分区/.test(name) ? 1 : 0);
  const candidates = [...workbook.worksheets].sort((a, b) => score(b.name) - score(a.name));
  for (const sheet of candidates) {
    const columns = locateColumns(sheet);
    if (columns.map) return { sheet, columns };
  }
  return null;
}

export function parseRegionWorkbooks(
  thermalWorkbook: ExcelJS.Workbook,
  standardWorkbook: ExcelJS.Workbook
): RegionImportResult {
  const errors: RegionImportError[] = [];
  const thermalPicked = pickSheet(thermalWorkbook);
  const standardPicked = pickSheet(standardWorkbook);
  if (!thermalPicked) return { rows: [], errors: [{ sheetName: "-", rowNumber: 0, code: "SHEET_MISSING", message: "城市表没有可识别的工作表（需含 序号/省份/地级市/热工分区代码/一级分区 表头）" }], stats: { thermalRows: 0, standardRows: 0, imported: 0, duplicateCodes: [], climateZones: [] } };
  if (!standardPicked) return { rows: [], errors: [{ sheetName: "-", rowNumber: 0, code: "SHEET_MISSING", message: "标准汇总表没有可识别的工作表" }], stats: { thermalRows: 0, standardRows: 0, imported: 0, duplicateCodes: [], climateZones: [] } };

  const thermalSheet = thermalPicked.sheet;
  const standardSheet = standardPicked.sheet;

  // ---- 标准文本先建索引：以序号为准，名称仅作交叉校验
  const standardByNo = new Map<number, { residential: string | null; public: string | null; city: string; province: string }>();
  const standardColumns = standardPicked.columns;
  const stdMap = standardColumns.map;
  if (stdMap) {
    for (let rowNumber = standardColumns.headerRow + 1; rowNumber <= standardSheet.rowCount; rowNumber += 1) {
      const row = standardSheet.getRow(rowNumber);
      const no = Number(cellText(row.getCell(stdMap.no).value));
      const city = cellText(row.getCell(stdMap.city).value);
      if (!city) continue;
      if (!Number.isInteger(no) || no <= 0) {
        errors.push({ sheetName: standardSheet.name, rowNumber, code: "STANDARD_NO_INVALID", message: "标准汇总表序号不是正整数，无法与城市表对齐" });
        continue;
      }
      standardByNo.set(no, {
        residential: stdMap.residential ? cellText(row.getCell(stdMap.residential).value) || null : null,
        public: stdMap.public ? cellText(row.getCell(stdMap.public).value) || null : null,
        city,
        province: cellText(row.getCell(stdMap.province).value)
      });
    }
  }

  // ---- 城市表逐行解析
  const rows: RegionImportRow[] = [];
  const seenCodes = new Map<string, number>();
  const duplicateCodes = new Set<string>();
  const zones = new Map<string, { code: string; name: string; levelOneName: string }>();
  const thermalColumns = thermalPicked.columns;
  const thermMap = thermalColumns.map;
  let dataRowCount = 0;

  if (!thermMap) {
    errors.push({ sheetName: thermalSheet.name, rowNumber: 0, code: "HEADER_NOT_FOUND", message: thermalColumns.problems.join("；") });
  } else {
    for (let rowNumber = thermalColumns.headerRow + 1; rowNumber <= thermalSheet.rowCount; rowNumber += 1) {
      const row = thermalSheet.getRow(rowNumber);
      const city = cellText(row.getCell(thermMap.city).value);
      const province = cellText(row.getCell(thermMap.province).value);
      if (!city && !province) continue;
      dataRowCount += 1;

      const sourceNoRaw = cellText(row.getCell(thermMap.no).value);
      const sourceNo = Number(sourceNoRaw);
      if (!Number.isInteger(sourceNo) || sourceNo <= 0) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "SOURCE_NO_INVALID", message: `序号「${sourceNoRaw}」不是正整数` });
        continue;
      }
      if (!province) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "PROVINCE_MISSING", message: "省份为空" });
        continue;
      }
      if (!city) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "CITY_MISSING", message: "城市为空" });
        continue;
      }
      const zoneCode = cellText(row.getCell(thermMap.zone).value).toUpperCase();
      if (!CLIMATE_ZONE_PATTERN.test(zoneCode)) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "CLIMATE_ZONE_INVALID", message: `热工分区代码「${zoneCode}」不符合 1A–5D 形态` });
        continue;
      }
      const code = buildRegionCode(province, city);
      if (code.length > MAX_CODE_LENGTH) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "CODE_TOO_LONG", message: `编码「${code}」超过 ${MAX_CODE_LENGTH} 字符` });
        continue;
      }
      const existing = seenCodes.get(code);
      if (existing !== undefined) {
        duplicateCodes.add(code);
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "DUPLICATE_CODE", message: `编码「${code}」与第 ${existing} 行重复` });
        continue;
      }
      seenCodes.set(code, rowNumber);

      const zoneLevelOne = cellText(row.getCell(thermMap.levelOne).value);
      const zoneLevelTwo = thermMap.levelTwo ? cellText(row.getCell(thermMap.levelTwo).value) : "";
      if (!zones.has(zoneCode)) {
        zones.set(zoneCode, { code: zoneCode, name: zoneLevelTwo || zoneCode, levelOneName: zoneLevelOne });
      }

      const standard = standardByNo.get(sourceNo);
      if (!standard) {
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "STANDARD_ROW_MISSING", message: `标准汇总表缺少序号 ${sourceNo}，该城市节能标准需人工补录` });
      } else if (standard.city !== city || (standard.province && standard.province !== province)) {
        // 行序漂移的早期预警：两份表必须逐行对齐，否则按序号连接会张冠李戴
        errors.push({ sheetName: thermalSheet.name, rowNumber, code: "STANDARD_ROW_MISMATCH", message: `序号 ${sourceNo} 在两表中城市不一致（${city} ≠ ${standard.city}）` });
      }

      rows.push({
        sourceNo,
        provinceName: province,
        name: city,
        shortName: deriveShortName(city),
        code,
        climateZoneCode: zoneCode,
        zoneLevelOne,
        zoneLevelTwo,
        mappingNote: thermMap.source ? cellText(row.getCell(thermMap.source).value) : "",
        standards: {
          RESIDENTIAL: standard?.residential ?? null,
          PUBLIC: standard?.public ?? null
        }
      });
    }
  }

  return {
    rows,
    errors,
    stats: {
      thermalRows: dataRowCount,
      standardRows: standardByNo.size,
      imported: rows.length,
      duplicateCodes: [...duplicateCodes],
      climateZones: [...zones.values()].sort((a, b) => a.code.localeCompare(b.code))
    }
  };
}
