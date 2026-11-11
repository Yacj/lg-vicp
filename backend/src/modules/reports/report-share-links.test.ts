import "dotenv/config";
import { expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { disableReportShareLinks, listOwnReportShareLinks, ownReportSharePredicate, reportSharePredicate } from "./report-share-links.js";
it("分享查询始终限制创建者和精确目标类型，没有附件时不扩大范围", () => {
  const dialect = new PgDialect();
  const empty = dialect.sqlToQuery(ownReportSharePredicate("viewer", "report", [] )!);
  expect(empty.params).toEqual(["viewer", "REPORT", "report"]);
  expect(empty.sql).not.toContain("REPORT_ARTIFACT");
  const withFile = dialect.sqlToQuery(ownReportSharePredicate("viewer", "report", ["file-a", "file-b"])!);
  expect(withFile.params).toEqual(["viewer", "REPORT", "report", "REPORT_ARTIFACT", "file-a", "file-b"]);
  expect(withFile.sql).toContain('"share_links"."created_by_id" =');
});
it("报告分享范围覆盖报告本身与其文件，且不限创建者", () => {
  const dialect = new PgDialect();
  const empty = dialect.sqlToQuery(reportSharePredicate("report", [])!);
  expect(empty.params).toEqual(["REPORT", "report"]);
  expect(empty.sql).not.toContain("REPORT_ARTIFACT");
  const withFile = dialect.sqlToQuery(reportSharePredicate("report", ["file-a", "file-b"])!);
  expect(withFile.params).toEqual(["REPORT", "report", "REPORT_ARTIFACT", "file-a", "file-b"]);
  expect(withFile.sql).not.toContain("created_by_id");
});
it("停用只命中仍启用的本报告链接，返回审计所需的最小字段", async () => {
  const dialect = new PgDialect();
  let captured: any;
  const db = { update: () => ({ set: (values: any) => ({ where: (predicate: any) => {
    captured = { values, ...dialect.sqlToQuery(predicate) };
    return { returning: async () => [{ id: "share-1", projectId: null }] };
  } }) }) };
  const disabled = await disableReportShareLinks(db as never, "report", ["file-a"]);
  expect(disabled).toEqual([{ id: "share-1", projectId: null }]);
  expect(captured.values.enabled).toBe(false);
  expect(captured.params).toEqual(["REPORT", "report", "REPORT_ARTIFACT", "file-a", true]);
  expect(captured.sql).toContain('"share_links"."enabled" =');
});
it("详情分享仅暴露管理所需元数据，不返回冻结内容/其他会话资料", async () => {
  let projection: Record<string, unknown> = {};
  const chain: any = { from: () => chain, where: () => chain, orderBy: () => [] };
  await listOwnReportShareLinks({ db: { select: (selection: any) => { projection = selection; return chain; } } } as any, "viewer", "report", []);
  expect(projection).toHaveProperty("token");expect(projection).not.toHaveProperty("snapshotJson");
});
