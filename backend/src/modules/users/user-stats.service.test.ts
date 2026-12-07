import "dotenv/config";
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { loginLogs, users } from "../../db/schema.js";
import {
  activeUserWhere,
  fillUserDaily,
  successLoginWhere
} from "./user-stats.service.js";

function render(build: (db: ReturnType<typeof drizzle>) => { toSQL: () => { sql: string; params: unknown[] } }) {
  const client = postgres("postgres://127.0.0.1:9/none", { max: 1 });
  try {
    return build(drizzle(client)).toSQL();
  }
  finally {
    void client.end({ timeout: 0 });
  }
}

describe("用户统计补零", () => {
  it("没有注册和登录的日期补 0", () => {
    expect(fillUserDaily(
      ["2026-11-22", "2026-11-23", "2026-11-24"],
      [{ date: "2026-11-23", value: 2 }],
      []
    )).toEqual({
      daily: [
        { date: "2026-11-22", newUsers: 0, logins: 0 },
        { date: "2026-11-23", newUsers: 2, logins: 0 },
        { date: "2026-11-24", newUsers: 0, logins: 0 }
      ],
      newUsers: 2,
      loginCount: 0
    });
  });
});

describe("用户统计口径", () => {
  it("累计用户排除已删除账号", () => {
    const rendered = render((db) => db.select().from(users).where(activeUserWhere({
      id: "admin-1",
      accessibleUserIds: null
    })));
    const text = rendered.sql.toLowerCase();
    expect(text).toContain("deleted_at");
    expect(text).toContain("is null");
  });

  it("登录统计只保留成功结果", () => {
    const rendered = render((db) => db.select().from(loginLogs).where(successLoginWhere({
      id: "admin-1",
      accessibleUserIds: null
    })));
    expect(rendered.sql.toLowerCase()).toContain("result");
    expect(rendered.params).toContain("SUCCESS");
    expect(rendered.params).not.toContain("FAILED");
  });

  it("收窄后的账号范围写进用户与登录条件", () => {
    const actor = { id: "lead-1", accessibleUserIds: ["lead-1", "member-2"] };
    const usersSql = render((db) => db.select().from(users).where(activeUserWhere(actor)));
    const loginsSql = render((db) => db.select().from(loginLogs).where(successLoginWhere(actor)));
    expect(usersSql.params).toEqual(expect.arrayContaining(["lead-1", "member-2"]));
    expect(loginsSql.params).toEqual(expect.arrayContaining(["SUCCESS", "lead-1", "member-2"]));
  });
});
