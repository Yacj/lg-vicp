import "dotenv/config";
import { expect, it } from "vitest";
import { reportCustomerContent } from "./report-customer-content.js";
import { renderTemplateHtml, renderTemplateWord } from "./report-template-render.js";
import { confirmedSolutionFixture } from "../ai/solution-report.fixture.js";
import { toSolutionDocumentModel } from "../ai/solution-document-model.js";
import { DEFAULT_REPORT_SECTIONS } from "./report-template.service.js";
import { unzipSync, strFromU8 } from "fflate";

it("历史对象的内部字段不成为正文，HTML与Word保留可读工程事实", async () => {
  const id = "c100b31b-22b3-410a-9624-0ac3b3fe2778";
  const value = { name: "客户参考方案", id, sourcePageId: id, ruleJson: { K: .2322, thicknessMm: 25, internalToken: "SECRET" },
    selectedAnswers: [{ messageId: id, content: "按25mm做法继续核对。", model: "deepseek-chat", createdAt: "2026-10-26T01:12:53Z" }] };
  const payload = { template: { sections: [{ key: "selection", title: "方案内容", enabled: true, order: 1, sourceType: "DATA" as const }] }, selection: value };
  const before = structuredClone(payload);
  const html = renderTemplateHtml(payload);
  const docx = unzipSync(await renderTemplateWord(payload));
  for (const text of [html, strFromU8(docx["word/document.xml"]!)]) {
    for (const visible of ["客户参考方案", "0.2322", "25", "传热系数", "2026-10-26 09:12:53"]) expect(text).toContain(visible);
    for (const hidden of [id, "sourcePageId", "ruleJson", "messageId", "deepseek-chat", "SECRET"]) expect(text).not.toContain(hidden);
  }
  expect(payload).toEqual(before);
  expect(reportCustomerContent({ unrecognizedBackendField: "no" })).toEqual({});
});
it("正式PDF投影显示冻结姓名与时间，不打印确认ID和快照ID", () => {
  const snapshot = confirmedSolutionFixture(); snapshot.payload.confirmedByName = "张设计师";
  const c = snapshot.payload.candidates[0]!;
  Object.assign(c, { sourcePageId: undefined, constructionCode: "MODEL-PRIVATE-NEW", schemeCode: "MODEL-PRIVATE-NEW", schemeName: "整体当量法参考做法", sourceType: "CALCULATED", calcMode: "EQUIVALENT" });
  snapshot.payload.referencePages = [];
  const model = toSolutionDocumentModel(snapshot);
  const html = renderTemplateHtml({ reportType: "technical_scheme", generatedAt: "2026-10-26T01:15:52.157Z", generatedByName: "李销售", documentModel: model, template: { sections: DEFAULT_REPORT_SECTIONS } });
  for (const name of ["张设计师", "李销售", "2026-10-26 09:15:52", "整体当量法参考做法", "0.1245"]) expect(html).toContain(name);
  for (const hidden of ["MODEL-PRIVATE-NEW", snapshot.id, "确认人标识", "方案快照：", "2026-10-26T"]) expect(html).not.toContain(hidden);
  expect(model.solutionSnapshotId).toBe(snapshot.id); expect(model.confirmedBy).toBe(snapshot.confirmedBy);
});
