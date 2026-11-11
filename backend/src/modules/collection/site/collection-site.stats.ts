/**
 * 采集统计（全局看板）。
 *
 * 口径统一说明：
 * - 所有数字都落在同一个时间窗内（含起点那天），不再出现「总数是全量、趋势是近 N 天」的错位。
 * - 时间桶按 Asia/Shanghai 自然日/月/年切分；窗口起点也在该时区取零点，
 *   避免服务器跑在 UTC 时第一桶少算 8 小时。
 * - 只统计 SUCCESS / FAILED 记录；「跳过」本来就不写记录表，不会污染成功率。
 */
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import { collectionRecords, collectionRuns, collectionSources } from "../../../db/schema.js";
import type { AuthUser } from "../../../shared/auth-user.js";
import { ForbiddenError } from "../../../shared/errors.js";

export type StatsGranularity = "day" | "month" | "year";

/** 各粒度允许的最大桶数，防止一次拉十年把库拖垮 */
const MAX_LIMIT: Record<StatsGranularity, number> = { day: 90, month: 24, year: 10 };
const DEFAULT_LIMIT: Record<StatsGranularity, number> = { day: 14, month: 12, year: 3 };
const FORMAT: Record<StatsGranularity, string> = {
  day: "YYYY-MM-DD",
  month: "YYYY-MM",
  year: "YYYY"
};
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export type StatsRange = {
  granularity: StatsGranularity;
  limit: number;
  /** 查询起点（含），UTC 时间；对应上海时区那一桶的零点 */
  since: Date;
  /** 桶 key，从旧到新 */
  buckets: string[];
  format: string;
};

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * 计算时间窗与桶列表。`now` 可注入，方便单测固定时间。
 * 桶 key 与 SQL 里的 to_char 输出格式一致，前端拿到的是同一套字符串。
 */
export function resolveStatsRange(
  granularity: StatsGranularity,
  limit: number | undefined,
  now: Date = new Date()
): StatsRange {
  const max = MAX_LIMIT[granularity];
  const size = Math.min(Math.max(Math.trunc(limit ?? DEFAULT_LIMIT[granularity]), 1), max);

  // 先把 now 平移到「上海墙上时间」，再用 UTC 接口取年月日，避免受服务器时区影响
  const wall = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const year = wall.getUTCFullYear();
  const month = wall.getUTCMonth();
  const day = wall.getUTCDate();

  const buckets: string[] = [];
  let startUtc: number;

  if (granularity === "day") {
    startUtc = Date.UTC(year, month, day - (size - 1));
    for (let index = 0; index < size; index += 1) {
      const cursor = new Date(startUtc + index * 24 * 60 * 60 * 1000);
      buckets.push(
        `${cursor.getUTCFullYear()}-${pad(cursor.getUTCMonth() + 1)}-${pad(cursor.getUTCDate())}`
      );
    }
  } else if (granularity === "month") {
    startUtc = Date.UTC(year, month - (size - 1), 1);
    for (let index = 0; index < size; index += 1) {
      const cursor = new Date(Date.UTC(year, month - (size - 1) + index, 1));
      buckets.push(`${cursor.getUTCFullYear()}-${pad(cursor.getUTCMonth() + 1)}`);
    }
  } else {
    startUtc = Date.UTC(year - (size - 1), 0, 1);
    for (let index = 0; index < size; index += 1) {
      buckets.push(String(year - (size - 1) + index));
    }
  }

  return {
    granularity,
    limit: size,
    // startUtc 是「上海墙上零点」，减回 8 小时得到真实 UTC 时刻
    since: new Date(startUtc - SHANGHAI_OFFSET_MS),
    buckets,
    format: FORMAT[granularity]
  };
}

/**
 * 时间桶表达式。
 *
 * 格式串必须**内联成字面量**：如果走参数占位（`to_char(x, $1)`），Postgres 会把它当成
 * 非常量表达式，GROUP BY 里的同一表达式因为参数下标不同（$1 / $4）对不上，
 * 直接报 `column "collected_at" must appear in the GROUP BY clause`。
 * `FORMAT` 是固定白名单，拼接安全。
 */
export function bucketExpression(granularity: StatsGranularity) {
  return sql<string>`to_char(${collectionRecords.collectedAt} at time zone 'Asia/Shanghai', ${sql.raw(`'${FORMAT[granularity]}'`)})`;
}

export type StatsCell = { bucket: string; success: number; failed: number };
export type StatsSourceRow = {
  sourceId: string;
  name: string;
  total: number;
  success: number;
  failed: number;
  /** 与 range.buckets 一一对应的序列，供堆叠图与明细表共用 */
  cells: StatsCell[];
};

export type SiteOverviewStats = {
  granularity: StatsGranularity;
  limit: number;
  /** 窗口起止（上海时区日期，含端点） */
  range: { from: string; to: string };
  buckets: string[];
  totals: { records: number; success: number; failed: number; runs: number };
  /** 每个桶的全源合计，画折线/柱状用 */
  daily: StatsCell[];
  /** 按数据源拆分，按总条数降序 */
  bySource: StatsSourceRow[];
};

export async function getSiteOverviewStats(
  deps: { db: Database },
  user: AuthUser,
  input: { granularity: StatsGranularity; limit?: number }
): Promise<SiteOverviewStats> {
  if (
    user.role !== "SUPER_ADMIN" &&
    !(user.permissionCodes ?? []).includes("system:collection:list")
  ) {
    throw new ForbiddenError("当前账号没有采集管理权限");
  }

  const range = resolveStatsRange(input.granularity, input.limit);

  const sourceRows = await deps.db
    .select({
      id: collectionSources.id,
      name: collectionSources.name,
      createdById: collectionSources.createdById,
      visibility: collectionSources.visibility
    })
    .from(collectionSources)
    .where(eq(collectionSources.kind, "SITE"));

  const visible = sourceRows.filter(
    (row) =>
      user.role === "SUPER_ADMIN" ||
      row.createdById === user.id ||
      row.visibility !== "PRIVATE"
  );

  const empty: SiteOverviewStats = {
    granularity: range.granularity,
    limit: range.limit,
    range: {
      from: range.buckets[0] ?? "",
      to: range.buckets[range.buckets.length - 1] ?? ""
    },
    buckets: range.buckets,
    totals: { records: 0, success: 0, failed: 0, runs: 0 },
    daily: range.buckets.map((bucket) => ({ bucket, success: 0, failed: 0 })),
    bySource: []
  };
  if (visible.length === 0) return empty;

  const ids = visible.map((row) => row.id);
  const bucketExpr = bucketExpression(range.granularity);

  const grouped = await deps.db
    .select({
      bucket: bucketExpr,
      sourceId: collectionRecords.sourceId,
      status: collectionRecords.runStatus,
      value: count()
    })
    .from(collectionRecords)
    .where(
      and(
        gte(collectionRecords.collectedAt, range.since),
        inArray(collectionRecords.sourceId, ids)
      )
    )
    .groupBy(bucketExpr, collectionRecords.sourceId, collectionRecords.runStatus);

  const bucketIndex = new Map(range.buckets.map((bucket, index) => [bucket, index]));
  const perSource = new Map<string, StatsSourceRow>();
  for (const row of visible) {
    perSource.set(row.id, {
      sourceId: row.id,
      name: row.name,
      total: 0,
      success: 0,
      failed: 0,
      cells: range.buckets.map((bucket) => ({ bucket, success: 0, failed: 0 }))
    });
  }

  for (const row of grouped) {
    const key = String(row.bucket ?? "");
    const index = bucketIndex.get(key);
    const target = row.sourceId ? perSource.get(row.sourceId) : undefined;
    if (index === undefined || !target) continue;
    const value = Number(row.value ?? 0);
    const cell = target.cells[index]!;
    if (row.status === "SUCCESS") {
      cell.success += value;
      target.success += value;
      empty.daily[index]!.success += value;
    } else if (row.status === "FAILED") {
      cell.failed += value;
      target.failed += value;
      empty.daily[index]!.failed += value;
    }
    target.total = target.success + target.failed;
  }

  const [runsRow] = await deps.db
    .select({ value: count() })
    .from(collectionRuns)
    .where(
      and(
        gte(collectionRuns.startedAt, range.since),
        inArray(collectionRuns.sourceId, ids)
      )
    );

  empty.totals = {
    records: empty.daily.reduce((sum, cell) => sum + cell.success + cell.failed, 0),
    success: empty.daily.reduce((sum, cell) => sum + cell.success, 0),
    failed: empty.daily.reduce((sum, cell) => sum + cell.failed, 0),
    runs: Number(runsRow?.value ?? 0)
  };
  empty.bySource = [...perSource.values()]
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);

  return empty;
}
