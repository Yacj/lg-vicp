import { describe, expect, it } from "vitest";
import { pickThicknessFirstOptions } from "./thickness-first-answer.js";

function makeFakeApp(rows: Array<{
  thicknessMm: number;
  kValue: number;
  schemeCode: string;
  isDefault: boolean;
  systemName: string;
}>) {
  return {
    db: {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: async () => rows
            })
          })
        })
      })
    }
  } as never;
}

describe("pickThicknessFirstOptions", () => {
  const ROWS = [
    { thicknessMm: 50, kValue: 0.12, schemeCode: "外墙A1-1", isDefault: true, systemName: "I型VICP薄抹灰外保温系统" },
    { thicknessMm: 60, kValue: 0.269, schemeCode: "外墙A1-1", isDefault: true, systemName: "I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统" },
    { thicknessMm: 40, kValue: 0.259, schemeCode: "外墙E1-1", isDefault: true, systemName: "CB型VICP复合外模板保温系统" }
  ];

  it("当量口径下纯薄抹灰 50mm 不多加固定层，不会误判为 >50mm", async () => {
    const picks = await pickThicknessFirstOptions(makeFakeApp(ROWS), {
      targetK: 0.27,
      minThicknessMm: 50,
      minExclusive: true,
      calculationMode: "EQUIVALENT"
    });
    expect(picks.some(p => p.systemName === "I型VICP薄抹灰外保温系统")).toBe(false);
    expect(picks.map(p => p.systemName)).toContain("I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统");
  });

  it("指定薄抹灰关键词时优先返回满足厚度的外贴热固薄抹灰", async () => {
    const picks = await pickThicknessFirstOptions(makeFakeApp(ROWS), {
      targetK: 0.27,
      minThicknessMm: 50,
      minExclusive: true,
      calculationMode: "EQUIVALENT",
      preferSystemKeyword: "薄抹灰"
    });
    expect(picks).toHaveLength(1);
    expect(picks[0]!.systemName).toBe("I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统");
    expect(picks[0]!.plateThicknessMm).toBe(75);
    expect(picks[0]!.fixedLayerMm).toBe(15);
  });
});
