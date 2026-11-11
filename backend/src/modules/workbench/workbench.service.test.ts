import "dotenv/config";
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { reports } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { USER_ROLES } from "../../shared/constants.js";
import { buildDateSeries, hasPermission, reportScopeWhere } from "./workbench.service.js";

const superAdmin: AuthUser = {
  id: "admin-1",
  role: USER_ROLES.SUPER_ADMIN,
  channelType: null,
  adminLoginEnabled: true,
  clientType: "B_ADMIN"
};

const channelUser: AuthUser = {
  id: "channel-1",
  role: USER_ROLES.CHANNEL_USER,
  channelType: "DEALER",
  adminLoginEnabled: true,
  clientType: "B_ADMIN",
  permissionCodes: ["system:ai:conversation:list"]
};

function renderScopeSql(user: AuthUser): string {
  const client = postgres("postgres://127.0.0.1:9/none", { max: 1 });
  try {
    return drizzle(client).select().from(reports).where(reportScopeWhere(user)).toSQL().sql.toLowerCase();
  }
  finally {
    void client.end({ timeout: 0 });
  }
}

describe("工作台权限判定", () => {
  it("超级管理员不需要权限码即放行", () => {
    expect(hasPermission(superAdmin, "system:anything:list")).toBe(true);
  });

  it("普通账号按权限码判定，缺码即拒绝", () => {
    expect(hasPermission(channelUser, "system:ai:conversation:list")).toBe(true);
    expect(hasPermission(channelUser, "system:report:generate")).toBe(false);
  });
});

describe("工作台报告范围", () => {
  it("平台级账号不做范围收窄", () => {
    expect(reportScopeWhere(superAdmin)).toBeUndefined();
  });

  it("C 端令牌上的超级管理员不享受平台全量范围", () => {
    expect(reportScopeWhere({ ...superAdmin, clientType: "C_APP" })).toBeDefined();
  });

  it("非平台账号按「自己创建或自己项目下」收窄，使用 exists 子查询", () => {
    const text = renderScopeSql(channelUser);
    expect(text).toContain("exists");
    expect(text).toContain("created_by_id");
    expect(text).toContain("deleted_at is null");
  });
});

describe("工作台日期序列", () => {
  it("长度与末尾日期固定（按 Asia/Shanghai 判定今天）", () => {
    const series = buildDateSeries(7, new Date("2026-10-27T14:04:10+08:00"));
    expect(series).toHaveLength(7);
    expect(series[0]).toBe("2026-10-21");
    expect(series[6]).toBe("2026-10-27");
  });

  it("跨月跨年连续不跳日", () => {
    const series = buildDateSeries(30, new Date("2026-01-02T00:30:00+08:00"));
    expect(series).toHaveLength(30);
    expect(series[29]).toBe("2026-01-02");
    expect(series[28]).toBe("2026-01-01");
    expect(series[27]).toBe("2025-12-31");
  });

  it("UTC 时间戳按上海日期归桶（不受服务器时区影响）", () => {
    // 2026-10-26T16:30:00Z = 上海 2026-10-27 00:30
    expect(buildDateSeries(1, new Date("2026-10-26T16:30:00Z"))).toEqual(["2026-10-27"]);
  });
});
