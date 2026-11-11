import "dotenv/config";
import { expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { listPlatformReports, platformReportListQuerySchema, reportContentSummary } from "./report-list.service.js";

function database() {
  const queries: Array<{ sql: string, params: unknown[] }> = [], limits: number[] = [];
  const db = { select: () => {
    let aggregate = true;
    const chain: any = { from: () => chain, leftJoin: () => { aggregate = false; return chain; },
      where: (value: any) => { queries.push(new PgDialect().sqlToQuery(value)); return chain; },
      orderBy: () => chain, offset: () => chain, limit: (n: number) => { limits.push(n); return chain; },
      then: (resolve: any) => Promise.resolve(aggregate ? [{ value: 1 }] : [{ report: { id: "report", reportType: "technical_scheme", status: "READY", contentJson: { title: "方案报告" }, createdAt: new Date(), publishedAt: null },
        creatorName: "后来改名", project: null, conversation: { id: "conversation", title: "外墙保温咨询" },
        snapshot: { generatedByName: "生成时姓名", documentModel: { solutions: [{ schemeName: "整体当量法参考做法", constructionCode: "HIDDEN-MODEL", thicknessMm: 25, kValue: .2322 }] } } }]).then(resolve) };
    return chain;
  } };
  return { db, queries, limits };
}
it("B端列表服务端分页、范围过滤；管理员可查全部，其他角色只查自己的报告", async () => {
  for (const role of ["SUPER_ADMIN", "CHANNEL_USER"]) {
    const { db, queries, limits } = database();
    const result = await listPlatformReports({ db } as any, { id: "current-user", clientType: "B_ADMIN", role } as any,
      platformReportListQuerySchema.parse({ page: 2, pageSize: 5, affiliation: "standalone", keyword: "方案" }));
    expect(result.total).toBe(1); expect(result.page).toBe(2); expect(limits).toEqual([5]);
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.sql).toContain('"reports"."deleted_at" is null');
      expect(query.sql).toContain('"reports"."project_id" is null');
      expect(query.params.includes("current-user")).toBe(role !== "SUPER_ADMIN");
    }
    expect(result.items[0]?.creator.name).toBe("生成时姓名");
    expect(result.items[0]?.conversation?.title).toBe("外墙保温咨询");
    expect(result.items[0]?.summary).toContain("25mm，K=0.2322");
    expect(result.items[0]?.summary).not.toContain("HIDDEN-MODEL");
  }
});
it("摘要不展开快照内部字段或任意JSON", () => {
  expect(reportContentSummary({ snapshotId: "hidden", ruleJson: { secret: "private" } }, null)).toBe("点击查看报告正文");
  expect(platformReportListQuerySchema.safeParse({ pageSize: 1000 }).success).toBe(false);
});
