import type { ReferencePageBlock } from "./reference-page.js";
import { readableReferenceAnnotations } from "../../shared/reference-annotations.js";

/** 疑点随实际引用展示，不依赖额外追问备注，不从异常数值猜测问题。 */
export function referenceSourceNotices(pages: readonly ReferencePageBlock[]) {
  return [...new Set(pages.flatMap(page => readableReferenceAnnotations(page.sourceIssues).map(issue =>
    `《${page.page.documentTitle}》${page.page.pageLabel ? `第${page.page.pageLabel}页` : "原页"}：${issue}`)))];
}
export function renderReferenceSourceNotices(pages: readonly ReferencePageBlock[]) {
  const notices = referenceSourceNotices(pages);
  return notices.length ? `资料中还有这些具体问题：\n${notices.map(notice => `- ${notice}`).join("\n")}` : "";
}
