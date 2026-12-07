import "dotenv/config";
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { count, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { aiConversations, aiMessages } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { USER_ROLES } from "../../shared/constants.js";
import {
  assistantUsageWhere,
  enumerateDates,
  fillDailyTokens,
  usageConversationScope
} from "./ai-usage.service.js";

const platformAdmin: AuthUser = {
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

function renderUsageSql(user: AuthUser) {
  const client = postgres("postgres://127.0.0.1:9/none", { max: 1 });
  try {
    return drizzle(client).select({
      answers: count(),
      input: sql`coalesce(sum(${aiMessages.tokenInput}), 0)`,
      output: sql`coalesce(sum(${aiMessages.tokenOutput}), 0)`
    }).from(aiMessages)
      .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
      .where(assistantUsageWhere(user))
      .toSQL();
  }
  finally {
    void client.end({ timeout: 0 });
  }
}

describe("用量日期补零", () => {
  it("窗口内没有记录的日期补 0，不丢天", () => {
    expect(fillDailyTokens(["2026-11-01", "2026-11-02", "2026-11-03"], [
      { date: "2026-11-02", tokensInput: 10, tokensOutput: 4 }
    ])).toEqual([
      { date: "2026-11-01", tokensInput: 0, tokensOutput: 0 },
      { date: "2026-11-02", tokensInput: 10, tokensOutput: 4 },
      { date: "2026-11-03", tokensInput: 0, tokensOutput: 0 }
    ]);
  });

  it("空结果整段为 0", () => {
    expect(fillDailyTokens(["2026-11-24"], [])).toEqual([
      { date: "2026-11-24", tokensInput: 0, tokensOutput: 0 }
    ]);
  });

  it("按日序列跨月连续", () => {
    expect(enumerateDates("2026-01-30", "2026-02-02")).toEqual([
      "2026-01-30",
      "2026-01-31",
      "2026-02-01",
      "2026-02-02"
    ]);
  });
});

describe("用量聚合口径", () => {
  it("合计只加 token_input 与 token_output，不把 reasoning_tokens 再加一次", () => {
    const rendered = renderUsageSql(platformAdmin);
    const text = rendered.sql.toLowerCase();
    expect(text).toContain("token_input");
    expect(text).toContain("token_output");
    expect(text).not.toContain("reasoning");
  });

  it("平台级账号不按会话归属人收窄", () => {
    expect(usageConversationScope(platformAdmin)).toBeUndefined();
    expect(renderUsageSql(platformAdmin).sql.toLowerCase()).not.toContain("user_id");
  });

  it("非平台账号只看自己的会话", () => {
    const rendered = renderUsageSql(channelUser);
    expect(rendered.sql.toLowerCase()).toContain("user_id");
    expect(rendered.params).toContain(channelUser.id);
  });
});
