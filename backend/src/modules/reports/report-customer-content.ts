import { customerCandidateName, customerDateTime, customerEntityText } from "../../shared/customer-display.js";

/** 历史/非方案报告的字段白名单。原始JSON只留在快照，不直接成为客户正文。 */
const labels: Record<string, string> = {
  sections: "报告章节", heading: "章节标题", disclaimer: "免责声明", title: "标题", name: "名称", description: "说明", summary: "摘要", content: "内容", text: "内容", note: "说明", notes: "说明",
  enterprise: "企业信息", company: "企业信息", companyName: "企业名称", address: "地址", phone: "联系电话", website: "网站",
  introduction: "简介", project: "项目信息", region: "地区", buildingType: "建筑类型", selectedAnswers: "对话内容",
  product: "产品", productName: "产品名称", productSpec: "产品规格", productParameters: "产品参数", specClass: "产品类型",
  thicknessMm: "厚度 mm", thickness: "厚度 mm", substrateThickness: "基层厚度 mm", substrateMaterial: "基层材料",
  lambda: "导热系数 λ", alpha: "修正系数 α", kValue: "传热系数 K", rValue: "热阻 R", K: "传热系数 K", R: "热阻 R",
  productThermalResistance: "产品层热阻 R", totalThermalResistance: "总热阻 R₀", totalResistance: "总热阻 R₀",
  parameterName: "参数名称", parameterValue: "参数值", value: "数值", unit: "单位", scheme: "构造做法", schemeName: "方案名称", system: "体系", systemName: "体系名称",
  selection: "方案选择", selectionReason: "选择说明", candidate: "参考方案", construction: "构造做法", layers: "材料层", layerName: "材料名称", order: "顺序",
  calcRecords: "计算记录", inputJson: "计算输入", resultJson: "计算结果", steps: "计算过程", formula: "公式", result: "结果", mode: "计算方法",
  rule: "计算规则", ruleJson: "计算规则", version: "版本", formulaVersion: "公式版本", standard: "标准依据", standardLimit: "标准限值", standardJson: "标准依据", standardName: "标准名称",
  nodes: "构造节点", acceptance: "施工验收依据", sources: "资料来源", source: "来源", ref: "位置", evidenceSource: "来源", evidenceRef: "来源位置", documentTitle: "资料名称", pageLabel: "印刷页码",
  comparison: "对比结果", conclusion: "结论", recommendations: "建议", risks: "注意事项", disclaimerText: "免责声明", benefits: "特点",
  generatedAt: "生成时间", createdAt: "记录时间", confirmedAt: "确认时间", generatedByName: "报告生成人", confirmedByName: "方案确认人"
};
const methods: Record<string, string> = { EQUIVALENT: "整体当量法", LAYERED: "分层法", REFERENCE_TABLE: "参考表取值" };
export function reportCustomerContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reportCustomerContent);
  if (!value || typeof value !== "object") return typeof value === "string" ? customerEntityText(value, []) : value;
  if (value instanceof Date) return customerDateTime(value);
  const row = value as Record<string, unknown>, result: Record<string, unknown> = {};
  const entity = typeof row.schemeName === "string" || typeof row.systemName === "string";
  if (entity) result["方案"] = customerCandidateName(row);
  for (const [key, item] of Object.entries(row)) {
    const label = labels[key] ?? ([...key].some(char => char >= "\u4e00" && char <= "\u9fff") ? key : undefined);
    if (!label) continue;
    if (["generatedAt", "createdAt", "confirmedAt"].includes(key)) result[label] = customerDateTime(item);
    else if (key === "mode") result[label] = methods[String(item)] ?? "未记录";
    else if (typeof item === "string") result[label] = customerEntityText(item, entity ? [row] : []);
    else result[label] = reportCustomerContent(item);
  }
  return result;
}
