import { describe, expect, it } from "vitest";
import { asConflictError, isUniqueViolation } from "./database-errors.js";

describe("唯一键冲突识别", () => {
  it("直接抛出的 Postgres 错误", () => {
    expect(isUniqueViolation({ code: "23505", constraint: "x_unique" })).toBe(true);
  });

  it("drizzle 包一层 cause 也能识别", () => {
    // 采集重复入库就是这种形状：外层只有 message，code 在 cause 上
    const wrapped = {
      name: "DrizzleQueryError",
      message: 'Failed query: insert into "collection_records" ...',
      cause: { code: "23505", constraint: "collection_records_fingerprint_unique" }
    };
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(asConflictError(wrapped, "重复采集")?.message).toBe("重复采集");
  });

  it("其他错误不误判", () => {
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation({ cause: { code: "23503" } })).toBe(false);
  });
});
