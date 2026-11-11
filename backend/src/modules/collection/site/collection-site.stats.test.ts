import "dotenv/config";
import { describe, expect, it } from "vitest";
import { resolveStatsRange } from "./collection-site.stats.js";

describe("统计时间窗", () => {
  it("按日：最后一桶是上海时区的今天", () => {
    // 2026-11-04T02:00Z = 上海 2026-11-04 10:00
    const range = resolveStatsRange("day", 14, new Date("2026-11-04T02:00:00.000Z"));
    expect(range.buckets).toHaveLength(14);
    expect(range.buckets.at(-1)).toBe("2026-11-04");
    expect(range.buckets[0]).toBe("2026-10-22");
    // 起点是上海 10-22 00:00 = UTC 10-21 16:00
    expect(range.since.toISOString()).toBe("2026-10-21T16:00:00.000Z");
  });

  it("服务器在 UTC 夜间也不会把「今天」算成昨天", () => {
    // 2026-11-03T20:00Z = 上海 2026-11-04 04:00
    const range = resolveStatsRange("day", 3, new Date("2026-11-03T20:00:00.000Z"));
    expect(range.buckets).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
  });

  it("按日跨月边界连续", () => {
    const range = resolveStatsRange("day", 5, new Date("2026-02-02T02:00:00.000Z"));
    expect(range.buckets).toEqual([
      "2026-01-29",
      "2026-01-30",
      "2026-01-31",
      "2026-02-01",
      "2026-02-02"
    ]);
  });

  it("按月与按年：桶 key 与起点都对", () => {
    const month = resolveStatsRange("month", 3, new Date("2026-11-04T02:00:00.000Z"));
    expect(month.buckets).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(month.since.toISOString()).toBe("2026-08-31T16:00:00.000Z");

    const year = resolveStatsRange("year", 3, new Date("2026-11-04T02:00:00.000Z"));
    expect(year.buckets).toEqual(["2024", "2025", "2026"]);
    expect(year.since.toISOString()).toBe("2023-12-31T16:00:00.000Z");
  });

  it("limit 缺省与越界都被夹在允许范围内", () => {
    const now = new Date("2026-11-04T02:00:00.000Z");
    expect(resolveStatsRange("day", undefined, now).limit).toBe(14);
    expect(resolveStatsRange("day", 999, now).limit).toBe(90);
    expect(resolveStatsRange("month", 0, now).limit).toBe(1);
    expect(resolveStatsRange("month", undefined, now).limit).toBe(12);
    expect(resolveStatsRange("year", undefined, now).limit).toBe(3);
  });
});

describe("时间桶 SQL（GROUP BY 报错的回归）", () => {
  it("格式串内联为字面量，不占参数位", async () => {
    const postgres = (await import("postgres")).default;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { collectionRecords } = await import("../../../db/schema.js");
    const { bucketExpression } = await import("./collection-site.stats.js");

    // 不会真的连库：只构造 SQL 文本
    const client = postgres("postgres://u:p@127.0.0.1:5432/none", { max: 1 });
    const db = drizzle(client);
    const query = db
      .select({ bucket: bucketExpression("day") })
      .from(collectionRecords)
      .groupBy(bucketExpression("day"));
    const compiled = query.toSQL();
    await client.end({ timeout: 0 });

    // 走参数占位会让 PG 认为是「非常量表达式」，GROUP BY 里参数下标不同就报
    // column "collected_at" must appear in the GROUP BY clause
    expect(compiled.sql).toContain("'YYYY-MM-DD'");
    expect(compiled.params).toHaveLength(0);
  });
});
