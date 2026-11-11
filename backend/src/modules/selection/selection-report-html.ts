const DISCLAIMER = "厚度倍数仅为甲方参考，不能折算成构造传热系数 K，也不能反推保温层厚度。";

function text(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

export function renderVicpSelectionHtml(content: Record<string, unknown>) {
  const requirements = content.requirements && typeof content.requirements === "object" ? content.requirements as Record<string, unknown> : {};
  const parts = Array.isArray(content.parts) ? content.parts as Array<Record<string, unknown>> : [];
  const comparison = content.comparison && typeof content.comparison === "object" ? content.comparison as Record<string, unknown> : null;
  const rows = comparison && Array.isArray(comparison.rows) ? comparison.rows as Array<Record<string, unknown>> : [];
  const partRows = parts.map(part => `<tr><td>${text(part.applicationPart === "ROOF" ? "屋面" : "外墙")}</td><td>${text(part.systemName || "体系待核验")}</td><td>${text(part.targetKComparator === "LT" ? "严格小于" : "不超过")} ${text(part.targetK)}</td><td>${text(part.calculationMode === "EQUIVALENT" ? "当量" : part.calculationMode === "LAYERED" ? "分层" : "待核验")}</td><td>${text(Array.isArray(part.warnings) && part.warnings.length ? part.warnings.join("；") : part.readiness === "NO_MATCH" ? "无符合项" : "已确认条件")}</td></tr>`).join("");
  const comparisonChapter = comparison?.requested === true && rows.length
    ? `<h2>传统材料对比</h2><p>${text(comparison.disclaimer || DISCLAIMER)}</p><table><tr><th>材料</th><th>导热系数</th><th>厚度</th><th>级别</th><th>防火等级</th></tr>${rows.map(row => `<tr><td>${text(row.materialName)}</td><td>${text(row.lambdaText || "未核验")}</td><td>${text(row.thicknessText || row.thicknessRatioText || "未提供")}</td><td>${text(row.materialGrade || "未提供")}</td><td>${text(row.combustionGrade || "未知")}</td></tr>`).join("")}</table>`
    : "";
  return `<article><h1>智能选型综合报告</h1><p>城市：${text(requirements.regionName || requirements.regionCode || "未解析")}；建筑类型：${text(requirements.buildingType === "PUBLIC" ? "公共建筑" : requirements.buildingType === "RESIDENTIAL" ? "居住建筑" : "未确认")}</p><h2>分部位条件</h2><table><tr><th>部位</th><th>体系</th><th>目标 K</th><th>算法</th><th>结论</th></tr>${partRows}</table>${comparisonChapter}<p>本报告只冻结确认当时的条件与已发布数据，不回写历史 PDF。</p></article>`;
}

export const selectionComparisonDisclaimer = DISCLAIMER;
