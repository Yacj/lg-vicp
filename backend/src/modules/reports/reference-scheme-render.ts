import { customerDateTime, customerText } from "../../shared/customer-display.js";
import { referenceSchemeDocumentSchema, REFERENCE_SCHEME_NOTICE } from "./reference-scheme-document.js";
import { solutionSchemeDocumentSchema, SOLUTION_SCHEME_NOTICE } from "./solution-scheme-document.js";

const text = (value: string) => customerText(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Worker只消费冻结资料；不让模型在报告阶段补写参数或结论。 */
type RenderBlock = { type: string, text?: string, headers?: string[], rows?: string[][] }

function renderHtml(title: string, generatedByName: string, generatedAt: string, notice: string,
  docSections: Array<{ heading: string, paragraphs: string[], table?: { headers: string[], rows: string[][] },
    blocks?: RenderBlock[],
    figures?: Array<{ imageDataUrl: string, caption: string, note?: string }> }>,
  issues: string[], footerNote: string): string {
  const renderTable = (headers: string[], rows: string[][]) =>
    `<table><thead><tr>${headers.map(h => `<th>${text(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${text(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const renderBlocks = (blocks: RenderBlock[]) => blocks.map(block =>
    block.type === "subheading" ? `<h3>${text(block.text ?? "")}</h3>`
      : block.type === "table" ? renderTable(block.headers ?? [], block.rows ?? [])
        : `<p>${text(block.text ?? "")}</p>`).join("");
  const renderFigures = (figures: Array<{ imageDataUrl: string, caption: string, note?: string }>) => figures.length
    ? `<div class="figures">${figures.map(figure => `<figure><img src="${figure.imageDataUrl}" alt="${text(figure.caption)}" />`
      + `<figcaption>${text(figure.caption)}${figure.note ? `<span class="fig-note">${text(figure.note)}</span>` : ""}</figcaption></figure>`).join("")}</div>`
    : "";
  const sections = docSections.map(section => `<section><h2>${text(section.heading)}</h2>${section.paragraphs.map(p => `<p>${text(p)}</p>`).join("")}${section.table
    ? renderTable(section.table.headers, section.table.rows) : ""}${section.blocks?.length ? renderBlocks(section.blocks) : ""}${section.figures?.length ? renderFigures(section.figures) : ""}</section>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
  @page{size:A4;margin:20mm 15mm}body{font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif;color:#18343d;line-height:1.65;font-size:12px}h1{font-size:27px;color:#146954}h2{font-size:18px;border-bottom:1px solid #4d8f81;padding-bottom:6px;margin-top:25px}h3{font-size:13.5px;color:#146954;margin:18px 0 6px;page-break-after:avoid}p{white-space:pre-wrap;overflow-wrap:anywhere}.notice{background:#fff5de;border-left:4px solid #bf8a2e;padding:12px}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;margin-bottom:6px}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #bdcbd4;padding:7px;overflow-wrap:anywhere;vertical-align:top}th{background:#edf5f3}footer{border-top:1px solid #bdcbd4;margin-top:25px;padding-top:10px;font-size:11px}
  .figures{display:flex;flex-direction:column;gap:14px;margin:14px 0}.figures figure{margin:0;break-inside:avoid;text-align:center}.figures img{max-width:100%;height:auto;border:1px solid #d5e0e5;background:#fff}.figures figcaption{font-size:11px;color:#3d5b66;margin-top:6px}.fig-note{display:block;color:#7b8f98;font-size:10px;margin-top:2px}</style></head><body>
  <h1>${text(title)}</h1><p>报告生成人：${text(generatedByName)}<br>生成时间：${text(customerDateTime(generatedAt))}（北京时间）</p>
  <div class="notice">${text(notice)}</div>${sections}
  <section><h2>需要核对的事项</h2>${(issues.length ? issues : ["现有资料尚未结合项目实际条件完成正式方案确认。"]).map(issue => `<p>${text(issue)}</p>`).join("")}</section>
  <footer>本报告由蓝格 VICP 建筑节能 AI 智配系统生成，工程结论应由专业人员复核。${text(footerNote)}</footer></body></html>`;
}

export function renderReferenceSchemeHtml(value: unknown): string {
  const doc = referenceSchemeDocumentSchema.parse(value);
  return renderHtml(doc.title, doc.generatedByName, doc.generatedAt, REFERENCE_SCHEME_NOTICE, doc.sections, doc.issues, "");
}

/**
 * 正式方案报告：章节结构与参考报告一致，但免责声明与「需要核对事项」的口径不同——
 * 这份是客户已确认条件下的方案结论，不能再说「尚未确认为正式方案」。
 */
export function renderSolutionSchemeHtml(value: unknown): string {
  const doc = solutionSchemeDocumentSchema.parse(value);
  return renderHtml(doc.title, doc.generatedByName, doc.generatedAt, SOLUTION_SCHEME_NOTICE, doc.sections, doc.issues,
    "按确认条件生成 · 施工前请专业复核");
}
