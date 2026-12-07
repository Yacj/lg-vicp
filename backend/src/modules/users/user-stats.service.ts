import type { FastifyInstance } from "fastify";
import { and, count, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { loginLogs, users } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { buildDateSeries } from "../workbench/workbench.service.js";

/**
 * 用户管理页统计。
 *
 * 新增 / 累计用户排除已删除账号。登录人数、登录次数只计成功登录，
 * 失败尝试不进入任何登录指标。数据范围与用户列表一致：
 * `accessibleUserIds === null` 为全量，否则只统计范围内账号。
 * 聚合不返回 IP、账号或日志原文。
 */

const TREND_TIMEZONE = "Asia/Shanghai";

export const USER_STATS_DAY_OPTIONS = [7, 30] as const;
export type UserStatsDays = (typeof USER_STATS_DAY_OPTIONS)[number];

export interface UserStatsDailyPoint {
  date: string;
  newUsers: number;
  logins: number;
}

export interface UserStats {
  days: UserStatsDays;
  newUsers: number;
  totalUsers: number;
  loginUsers: number;
  loginCount: number;
  daily: UserStatsDailyPoint[];
}

type ScopeActor = Pick<AuthUser, "id" | "accessibleUserIds">;

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function shanghaiMidnight(dateText: string): Date {
  return new Date(`${dateText}T00:00:00+08:00`);
}

/** 与用户列表 `userScopeWhere` 相同：null 全量，缺省退回本人，空数组恒假 */
export function userListScopeWhere(actor: ScopeActor) {
  if (actor.accessibleUserIds === null) return undefined;
  const ids = actor.accessibleUserIds ?? [actor.id];
  return ids.length > 0 ? inArray(users.id, ids) : sql`false`;
}

function loginUserScope(actor: ScopeActor) {
  if (actor.accessibleUserIds === null) return undefined;
  const ids = actor.accessibleUserIds ?? [actor.id];
  return ids.length > 0 ? inArray(loginLogs.userId, ids) : sql`false`;
}

/** 未删除用户。带 rangeStart 时只含该时刻之后注册的账号。 */
export function activeUserWhere(actor: ScopeActor, rangeStart?: Date) {
  return and(
    isNull(users.deletedAt),
    userListScopeWhere(actor),
    rangeStart ? gte(users.createdAt, rangeStart) : undefined
  );
}

/** 成功登录。失败结果被 `result = SUCCESS` 排除，不计入人数或次数。 */
export function successLoginWhere(actor: ScopeActor, rangeStart?: Date) {
  return and(
    eq(loginLogs.result, "SUCCESS"),
    isNotNull(loginLogs.userId),
    loginUserScope(actor),
    rangeStart ? gte(loginLogs.createdAt, rangeStart) : undefined
  );
}

export function fillUserDaily(
  dates: string[],
  newUserRows: Array<{ date: string; value: number }>,
  loginRows: Array<{ date: string; value: number }>
): { daily: UserStatsDailyPoint[]; newUsers: number; loginCount: number } {
  const newUsers = new Map(newUserRows.map((row) => [row.date, row.value]));
  const logins = new Map(loginRows.map((row) => [row.date, row.value]));
  const daily = dates.map((date) => ({
    date,
    newUsers: newUsers.get(date) ?? 0,
    logins: logins.get(date) ?? 0
  }));
  return {
    daily,
    newUsers: daily.reduce((sum, item) => sum + item.newUsers, 0),
    loginCount: daily.reduce((sum, item) => sum + item.logins, 0)
  };
}

export async function getUserStats(app: FastifyInstance, actor: ScopeActor, days: UserStatsDays, now = new Date()): Promise<UserStats> {
  const dates = buildDateSeries(days, now);
  const first = dates[0];
  const rangeStart = first ? shanghaiMidnight(first) : undefined;
  const userBucket = sql<string>`to_char(${users.createdAt} AT TIME ZONE ${TREND_TIMEZONE}, 'YYYY-MM-DD')`.as("bucket");
  const loginBucket = sql<string>`to_char(${loginLogs.createdAt} AT TIME ZONE ${TREND_TIMEZONE}, 'YYYY-MM-DD')`.as("bucket");

  const [totalRows, loginUserRows, newUserRows, loginRows] = await Promise.all([
    app.db.select({ value: count() }).from(users).where(activeUserWhere(actor)),
    app.db.select({
      value: sql<string>`count(distinct ${loginLogs.userId})`
    }).from(loginLogs).where(successLoginWhere(actor, rangeStart)),
    app.db.select({ bucket: userBucket, value: count() }).from(users)
      .where(activeUserWhere(actor, rangeStart))
      .groupBy(({ bucket }) => bucket),
    app.db.select({ bucket: loginBucket, value: count() }).from(loginLogs)
      .where(successLoginWhere(actor, rangeStart))
      .groupBy(({ bucket }) => bucket)
  ]);

  const filled = fillUserDaily(
    dates,
    newUserRows.map((row) => ({ date: row.bucket, value: toNumber(row.value) })),
    loginRows.map((row) => ({ date: row.bucket, value: toNumber(row.value) }))
  );

  return {
    days,
    newUsers: filled.newUsers,
    totalUsers: toNumber(totalRows[0]?.value),
    loginUsers: toNumber(loginUserRows[0]?.value),
    loginCount: filled.loginCount,
    daily: filled.daily
  };
}
