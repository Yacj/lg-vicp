import { describe, expect, it } from "vitest";
import { displayThickness, formatPlateThickness, plateThicknessFor } from "./insulation-plate.js";

/**
 * 基准：客户《热工计算汇总表中按标准当量计算和分层计算系统说明》H 列
 * 「保温板最小厚度（mm）（当量计算）」。
 *
 * 左边的 core 必须是**实际最薄档位**（库里 thermal_reference_rows 的最小值），
 * 不能拿标准表反推的「芯材最小厚度」代替——早期用 27/37 校准，
 * 结果 Y/G 的固定层被算成 31/28，实际档位一跑就多 3mm。
 */
const STANDARD_TABLE = [
  { system: "I型VICP复合外模板保温系统", eqMinPlate: 40, thinnestTier: 15, fixed: 25 },
  { system: "Ⅱ型VICP复合外模板保温系统", eqMinPlate: 40, thinnestTier: 10, fixed: 30 },
  { system: "Ⅲ型VICP复合外模板保温系统", eqMinPlate: 50, thinnestTier: 15, fixed: 35 },
  { system: "Y型VICP复合外模板保温系统", eqMinPlate: 58, thinnestTier: 30, fixed: 28 },
  { system: "G型VICP复合外模板保温系统", eqMinPlate: 65, thinnestTier: 40, fixed: 25 },
  { system: "CB型VICP复合外模板保温系统", eqMinPlate: 93, thinnestTier: 40, fixed: 53 },
  { system: "超低能耗用Y型VICP复合外模板保温系统", eqMinPlate: 93, thinnestTier: 40, fixed: 53 },
  { system: "超低能耗用G型VICP复合外模板保温系统", eqMinPlate: 90, thinnestTier: 40, fixed: 50 },
  { system: "I型VICP薄抹灰外保温系统", eqMinPlate: 15, thinnestTier: 5, fixed: 10 },
  { system: "Ⅱ型VICP薄抹灰外保温系统", eqMinPlate: 25, thinnestTier: 5, fixed: 20 },
  { system: "Ⅲ型VICP薄抹灰外保温系统", eqMinPlate: 35, thinnestTier: 10, fixed: 25 },
  { system: "I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统", eqMinPlate: 55, thinnestTier: 40, fixed: 15 },
  { system: "I型VICP复合保温装饰板保温系统", eqMinPlate: 25, thinnestTier: 15, fixed: 10 },
  { system: "Ⅱ型VICP复合保温装饰板保温系统", eqMinPlate: 25, thinnestTier: 5, fixed: 20 },
  { system: "Ⅲ型VICP复合保温装饰板保温系统", eqMinPlate: 35, thinnestTier: 10, fixed: 25 },
  { system: "Ⅰ型VICP屋面保温系统", eqMinPlate: 15, thinnestTier: 5, fixed: 10 },
  { system: "Ⅱ型VICP屋面保温系统", eqMinPlate: 25, thinnestTier: 5, fixed: 20 },
  { system: "Ⅲ型VICP屋面保温系统", eqMinPlate: 35, thinnestTier: 10, fixed: 25 },
  { system: "VICP金属面夹心板系统", eqMinPlate: 65, thinnestTier: 15, fixed: 50 }
];

describe("保温板成品厚度换算", () => {
  it.each(STANDARD_TABLE)("$system：最薄档位 $thinnestTier + 固定层 $fixed = 标准表 $eqMinPlate", row => {
    const plate = plateThicknessFor(row.system, row.thinnestTier);
    expect(plate.verified).toBe(true);
    expect(plate.fixedMm).toBe(row.fixed);
    expect(plate.plateMm).toBe(row.eqMinPlate);
  });

  /** 标准表备注写「VICP 板 18mm」，但图集分层页是 15；用 18 总数会对不上 */
  it("Y/G 型的 VICP 板按图集的 15mm 计，不用标准表备注的 18mm", () => {
    expect(plateThicknessFor("Y型VICP复合外模板保温系统", 30).plateMm).toBe(58);
    expect(plateThicknessFor("G型VICP复合外模板保温系统", 40).plateMm).toBe(65);
  });

  /** 外模板 Ⅱ型是最容易算错的一条：浆料是 15×2，不是 12.5×2 */
  it("Ⅱ型外模板 10mm 芯材的板厚是 40mm（不是 35mm）", () => {
    expect(plateThicknessFor("Ⅱ型VICP复合外模板保温系统", 10).plateMm).toBe(40);
  });

  it("CB 型按 AA 板 + AB 板叠厚：芯材 40 的板厚是 93mm", () => {
    const plate = plateThicknessFor("CB型VICP复合外模板保温系统", 40);
    expect(plate.plateMm).toBe(93);
    expect(plate.composition).toContain("50mm");
  });

  it("超低能耗优先于同型号的普通体系匹配", () => {
    expect(plateThicknessFor("超低能耗用G型VICP复合外模板保温系统", 40).fixedMm).toBe(50);
    expect(plateThicknessFor("G型VICP复合外模板保温系统", 40).fixedMm).toBe(25);
  });

  /** 不认识的体系不许瞎套固定层，否则客户会看到凭空的厚度 */
  it("没有映射的体系原样返回并标记未核验", () => {
    const plate = plateThicknessFor("某种未登记的保温系统", 30);
    expect(plate.verified).toBe(false);
    expect(plate.plateMm).toBe(30);
    expect(plate.fixedMm).toBe(0);
  });

  it("展示文案同时给出板厚与芯材", () => {
    expect(formatPlateThickness("I型VICP复合外模板保温系统", 15)).toBe("40mm（芯材 15mm）");
    expect(formatPlateThickness("某种未登记的保温系统", 30)).toBe("30mm");
  });

  it("复合外模板（CB/Y/G/超低能耗Y/G）当量行存的是可变芯材，displayThickness 也按成品板厚换算", () => {
    expect(displayThickness("超低能耗用Y型VICP复合外模板保温系统", 40, "EQUIVALENT")).toBe(93);
    expect(displayThickness("超低能耗用G型VICP复合外模板保温系统", 40, "EQUIVALENT")).toBe(90);
    expect(displayThickness("CB型VICP复合外模板保温系统", 40, "EQUIVALENT")).toBe(93);
    expect(displayThickness("I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统", 40, "EQUIVALENT")).toBe(55);
    expect(displayThickness("I型VICP复合外模板保温系统", 25, "EQUIVALENT")).toBe(25);
    expect(displayThickness("I型VICP薄抹灰外保温系统", 15, "EQUIVALENT")).toBe(15);
    expect(displayThickness("Ⅰ型VICP屋面保温系统", 15, "EQUIVALENT")).toBe(15);
    expect(displayThickness("Ⅰ型VICP屋面保温系统", 5, "LAYERED")).toBe(15);
    expect(displayThickness("Ⅱ型VICP屋面保温系统", 5, "LAYERED")).toBe(25);
    expect(displayThickness("Ⅱ型VICP屋面保温系统", 10, "LAYERED")).toBe(30);
    expect(displayThickness("Ⅱ型VICP屋面保温系统", 25, "EQUIVALENT")).toBe(25);
    expect(displayThickness("Ⅲ型VICP屋面保温系统", 10, "LAYERED")).toBe(35);
  });

  it("Y型/G型外模板按口径区分固定层：当量 28/25mm，分层 31/28mm（VICP外模板 18mm）", () => {
    expect(plateThicknessFor("Y型VICP复合外模板保温系统", 50, "LAYERED")).toMatchObject({
      fixedMm: 31,
      plateMm: 81
    });
    expect(plateThicknessFor("G型VICP复合外模板保温系统", 50, "LAYERED")).toMatchObject({
      fixedMm: 28,
      plateMm: 78
    });
    expect(displayThickness("Y型VICP复合外模板保温系统", 50, "LAYERED")).toBe(81);
    expect(displayThickness("G型VICP复合外模板保温系统", 50, "LAYERED")).toBe(78);
    expect(displayThickness("Y型VICP复合外模板保温系统", 30, "EQUIVALENT")).toBe(58);
    expect(displayThickness("G型VICP复合外模板保温系统", 40, "EQUIVALENT")).toBe(65);
  });
});
