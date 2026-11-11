import { expect, it } from "vitest";
import { renderReferenceSchemeHtml } from "./reference-scheme-render.js";
const input = () => ({ outputPolicy: "REFERENCE_SCHEME_V1", title: "参考方案报告", generatedAt: "2026-10-28T12:00:00.000Z", generatedByName: "测试用户",
  sourceMessageId: "internal-source", sourceFingerprint: "fingerprint", sections: [{ heading: "外墙A2-2", paragraphs: ["来源：《原表》第3页；数值没有重新计算。"],
    table: { headers: ["原表保温档厚 mm", "原表K"], rows: [["190", "0.527"]] } }], issues: ["保温档厚190mm与基层15mm需要核对"], provenance: { internalId: "VICP-LAYERED" } });
it("资料疑点清楚、原值不改、来源不丢；姓名日期可读，内部字段不进入正文", () => {
  const data = input(), before = structuredClone(data), html = renderReferenceSchemeHtml(data);
  expect(html).toContain("参考方案报告"); expect(html).toContain("尚未确认为正式方案"); expect(html).toContain("190"); expect(html).toContain("15mm");
  expect(html).toContain("测试用户"); expect(html).toContain("2026-10-28 20:00:00"); expect(html).toContain("《原表》第3页");
  expect(html).not.toContain("VICP-LAYERED"); expect(html).not.toContain("internal-source"); expect(html).not.toContain("fingerprint"); expect(data).toEqual(before);
});
it("参考文档不能冒用正式输出策略，也不能把HTML写进报告", () => {
  expect(() => renderReferenceSchemeHtml({ ...input(), outputPolicy: "SOLUTION_PDF_V1", solutionSnapshotId: "fake" })).toThrow();
  const data = input(); data.sections[0]!.paragraphs = ["<script>alert(1)</script>"];
  expect(renderReferenceSchemeHtml(data)).toContain("&lt;script&gt;"); expect(renderReferenceSchemeHtml(data)).not.toContain("<script>");
});
