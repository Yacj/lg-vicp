import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { buildKnowledgePageRenderModel } from "../../shared/knowledge-page-render.js";
import { renderConfirmedPageComparison } from "./confirmed-page-comparison.js";
const fixture = JSON.parse(readFileSync(new URL("../../../tests/fixtures/phase03-handoff/replay.json", import.meta.url), "utf8"));
const pages = (numbers: number[], thickness: number) => fixture.pages.filter((item: any) => numbers.includes(item.page.physicalPageNumber)).map((item: any) => {
  const renderModel = buildKnowledgePageRenderModel(item.page.id, item.data)!;
  return { page: { pageId: item.page.id, documentTitle: "客户图集", pageLabel: item.page.physicalPageNumber === 33 ? "53" : item.page.physicalPageNumber === 5 ? "25" : "26" }, renderModel,
    matches: renderModel.constructions.flatMap(construction => construction.options.filter(option => option.thicknessMm === thickness).map(option => ({ constructionId: construction.constructionId, optionId: option.optionId }))) };
});
it("四基层45mm全组比较，极值只属这四条；不改变来源或创建候选", () => {
  const input = pages([5, 6], 45), before = JSON.stringify(input);
  const answer = renderConfirmedPageComparison(input as any, { metric: "K", direction: "MIN", evidence: "哪个最低" });
  for (const value of ["A3-1", "A3-2", "A3-3", "A3-4", "0.302", "0.294", "0.293", "0.248", "3.313", "3.398", "3.416", "4.04", "A3-4的K最低"]) expect(answer).toContain(value);
  expect(JSON.stringify(input)).toBe(before);
});
it("按明确数量取低K档位，排序由实际参数决定，原来源和输入集合不变", () => {
  const input = pages([5, 6], 45), before = JSON.stringify(input);
  const answer = renderConfirmedPageComparison(input as any, { metric: "K", direction: "MIN", topCount: 2, evidence: "K最低的两种" });
  const rows = answer.split("\n").filter(line => line.startsWith("| ") && !line.startsWith("| 构造") && !line.startsWith("| ---"));
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("0.248"); expect(rows[1]).toContain("0.293");
  expect(answer).toContain("不是全库排名"); expect(JSON.stringify(input)).toBe(before);
});
it("屋面两构造20mm层R=3.2与主断面R=3.569/K=.28分别保留，产品R为空", () => {
  const input = pages([33], 20), before = JSON.stringify(input), answer = renderConfirmedPageComparison(input as any);
  for (const value of ["3.2", "3.569", "0.28", "不等于产品整体热阻", "未提供，保持缺失"]) expect(answer).toContain(value);
  expect(input[0].matches).toHaveLength(2); expect(JSON.stringify(input)).toBe(before);
});
it("多轮重复引用同一来源档位只展示一次，不按相同数值合并其他来源", () => {
  const input = pages([33], 20);
  const answer = renderConfirmedPageComparison([...input, ...input] as any);
  expect(answer.split("\n").filter(line => line.startsWith("| 平屋面"))).toHaveLength(2);
  const otherVersion = input.map(page => ({ ...page, page: { ...page.page, versionId: "另一版本" } }));
  expect(renderConfirmedPageComparison([...input, ...otherVersion] as any).split("\n").filter(line => line.startsWith("| 平屋面"))).toHaveLength(4);
});
it("比较表沿用各来源的原列名和符号；缺失或不同表头不能推断主断面、R₀或K", () => {
  const input = pages([33], 20), construction = input[0].renderModel.constructions[0];
  for (const item of input[0].renderModel.constructions) {
    item.sourceDisplayColumns = undefined;
    item.sourceColumns = [{ fieldKey: "totalThermalResistance", label: "传热阻", symbol: "R", unit: "(m²·K)/W", scope: "CONSTRUCTION" },
      { fieldKey: "kValue", label: "传热系数", symbol: null, unit: "W/(m²·K)", scope: "CONSTRUCTION" }];
  }
  const before = JSON.stringify(input), answer = renderConfirmedPageComparison(input as any);
  expect(answer.split("\n")[1]).toContain("传热阻 R (m²·K)/W");
  expect(answer.split("\n")[1]).not.toMatch(/主断面|R₀|系数 K/);
  expect(JSON.stringify(input)).toBe(before);
  construction.sourceColumns = undefined;
  const mixed = renderConfirmedPageComparison(input as any);
  expect(mixed.split("\n")[1]).not.toMatch(/待核|R₀|主断面/);
  expect(mixed).toContain("各来源的表头不完全相同");
  expect(mixed).toContain("传热阻 R (m²·K)/W：3.569");
});
it("范围不明的原表列保留原名和数值，并在表外说明不能拿来计算", () => {
  const input = pages([33], 20);
  for (const construction of input[0].renderModel.constructions) {
    construction.sourceDisplayColumns = undefined;
    construction.sourceColumns = [{ fieldKey: "totalThermalResistance", label: "原表热阻", scope: "UNKNOWN" }];
  }
  input[0].page.pageLabel = null;
  const before = JSON.stringify(input), text = renderConfirmedPageComparison(input as any);
  expect(text.split("\n")[1]).toContain("原表热阻");
  expect(text).toContain("3.569"); expect(text).toContain("未提供印刷页码");
  expect(text).toContain("资料没有说明部分热阻对应哪一部分"); expect(text).toContain("不能直接当作整块板或整个构造的热阻用于计算");
  expect(text).not.toMatch(/语义待核|源文表头待核/); expect(JSON.stringify(input)).toBe(before);
});
