import type { ReferencePageBlock } from "./reference-page.js";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { renderReferenceSourceNotices } from "./reference-source-notice.js";
type Construction = NonNullable<ReferencePageBlock["renderModel"]>["constructions"][number];
export const constructionLabelForRead = (construction: Construction) => construction.rawConstructionLabel || construction.constructionCode || construction.systemName || "原页构造";
function sourceHeader(construction: Construction, field: "totalThermalResistance" | "kValue") {
  const columns = (construction.sourceDisplayColumns ?? construction.sourceColumns)?.filter(column => column.fieldKey === field);
  const column = columns?.length === 1 ? columns[0] : undefined;
  if (!column?.label) return undefined;
  const label = column.symbol && !column.label.includes(column.symbol) ? `${column.label} ${column.symbol}` : column.label;
  return `${label}${column.unit ? ` ${column.unit}` : ""}`;
}

/** 仅消费已重验的实际引用匹配；全组比较，不造正式候选、来源或R口径。 */
export function renderConfirmedPageComparison(pages: ReferencePageBlock[], comparison?: DomainTurnSemantic["comparison"]) {
  const seen = new Set<string>();
  const rows = pages.flatMap(page => page.matches.flatMap(match => {
    const construction = page.renderModel?.constructions.find(item => item.constructionId === match.constructionId);
    const option = construction?.options.find(item => item.optionId === match.optionId);
    if (!construction || !option) return [];
    const key = JSON.stringify([page.page.documentId, page.page.versionId, page.page.pageId,
      match.confirmedRevision ?? page.renderModel?.confirmedRevision, construction.constructionId, option.optionId]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ page, construction, option }];
  }));
  const commonHeader = (field: "totalThermalResistance" | "kValue", fallback: string) => {
    const labels = rows.map(row => sourceHeader(row.construction, field));
    return labels[0] && labels.every(label => label === labels[0]) ? labels[0] : fallback;
  };
  const totalHeader = commonHeader("totalThermalResistance", "传热阻");
  const kHeader = commonHeader("kValue", "传热系数 W/(m²·K)");
  const rankKey = comparison?.metric === "K" ? "kValue" : comparison?.metric === "TOTAL_R" ? "totalThermalResistance" : "productThermalResistance";
  const rankComplete = rows.every(row => row.option[rankKey] != null);
  const displayRows = comparison?.topCount && rankComplete ? [...rows].sort((a, b) => comparison.direction === "MIN"
    ? a.option[rankKey]! - b.option[rankKey]! : b.option[rankKey]! - a.option[rankKey]!).slice(0, comparison.topCount) : rows;
  const heading = comparison?.topCount ? rankComplete
    ? `在本轮实际展示的 ${rows.length} 个档位中，按${comparison.metric}${comparison.direction === "MIN" ? "从低到高" : "从高到低"}取前 ${displayRows.length} 个比较；这不是全库排名：`
    : "部分档位缺少所问指标，暂不能可靠取前几名，先保留已有资料供核对：" : "以下按刚才实际展示的全部档位比较：";
  const lines = [heading, `| 构造/基层 | 厚度 mm | 原档位热阻 | ${totalHeader} | ${kHeader} | 来源 |`, "| --- | --- | --- | --- | --- | --- |"];
  const notes: string[] = [];
  for (const { page, construction, option } of displayRows) {
    const layers = option.layerValues?.flatMap(value => value.rValue == null ? [] : [`${construction.layers[value.layerIndex]?.name ?? "原构造层"}：${value.rValue}`]) ?? [];
    const resistance = option.productThermalResistance != null ? String(option.productThermalResistance) : layers.length ? layers.join("；") : "未提供";
    const cell = (field: "totalThermalResistance" | "kValue", header: string) => {
      const own = sourceHeader(construction, field);
      return `${own && own !== header ? `${own}：` : ""}${option[field] ?? "未提供"}`;
    };
    lines.push(`| ${constructionLabelForRead(construction)}${construction.baseMaterial ? ` / ${construction.baseMaterial}` : ""} | ${option.thicknessMm ?? "未提供"} | ${resistance} | ${cell("totalThermalResistance", totalHeader)} | ${cell("kValue", kHeader)} | ${page.page.documentTitle}，${page.page.pageLabel ?? "未提供印刷页码"} |`);
    if (layers.length) notes.push(`\n${constructionLabelForRead(construction)}的${layers.join("；")}来自逐档构造层证据（原表“热阻”列），不等于产品整体热阻。产品整体热阻${option.productThermalResistance == null ? "未提供，保持缺失" : "按独立字段保留"}。`);
  }
  lines.push(...notes);
  const columns = (construction: Construction) => construction.sourceDisplayColumns ?? construction.sourceColumns;
  if (["totalThermalResistance", "kValue"].some(field => {
    const labels = rows.map(row => sourceHeader(row.construction, field as "totalThermalResistance" | "kValue"));
    return labels.some(label => !label || label !== labels[0]);
  })) lines.push("\n资料说明：各来源的表头不完全相同，已分别保留能够查到的列名；未注明的名称或符号不作补写。请查看对应原页了解含义。");
  if (rows.some(row => columns(row.construction)?.some(column => column.scope === "UNKNOWN")))
    lines.push("\n资料没有说明部分热阻对应哪一部分，以上仅保留原表名称和数值，不能直接当作整块板或整个构造的热阻用于计算。");
  if (comparison && rows.length) {
    const key = comparison.metric === "K" ? "kValue" : comparison.metric === "TOTAL_R" ? "totalThermalResistance" : "productThermalResistance";
    const complete = rows.every(row => row.option[key] != null);
    if (complete) {
      const extreme = (comparison.direction === "MIN" ? Math.min : Math.max)(...rows.map(row => row.option[key]!));
      const names = rows.filter(row => row.option[key] === extreme).map(row => constructionLabelForRead(row.construction));
      lines.push(`\n这 ${rows.length} 条中，${names.join("、")}的${comparison.metric}${comparison.direction === "MIN" ? "最低" : "最高"}，为${extreme}。不能据此替换项目实际基层。`);
    } else lines.push("\n部分记录缺少所问独立指标，不能比较整个集合的极值。");
  }
  lines.push("\n数据来自本次实际引用的当前确认页，未重新查询、选择或确认方案；不同范围的热阻分别保留，参考值不代表计算或合规结论。");
  return [lines.join("\n"), renderReferenceSourceNotices([...new Set(rows.map(row => row.page))])].filter(Boolean).join("\n\n");
}
