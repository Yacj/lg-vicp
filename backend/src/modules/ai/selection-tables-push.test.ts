import "dotenv/config";
import { describe, expect, it } from "vitest";
import { shouldPushSelectionTables } from "./ai-generation.service.js";

/**
 * 同一个回答，实时推的和落库的必须是同一套表。
 * 线上真实事故：对比轮把候选表/参考页推给了前端，但落库时按「对比轮不补表」跳过了，
 * 结果客户刚生成完看得到推荐表格，从历史记录进来就没了。
 */
describe("选型表格推送与落库保持一致", () => {
  it("普通推荐轮：推", () => {
    expect(shouldPushSelectionTables({ hasPayload: true, storedComparison: null, reportQueued: false })).toBe(true);
  });

  it("对比轮：不推（对比表已经有自己的位置）", () => {
    expect(shouldPushSelectionTables({ hasPayload: true, storedComparison: { materials: [] }, reportQueued: false })).toBe(false);
  });

  it("报告轮：不推（报告卡片已经有自己的位置）", () => {
    expect(shouldPushSelectionTables({ hasPayload: true, storedComparison: null, reportQueued: true })).toBe(false);
  });

  it("没有可推内容时不推", () => {
    expect(shouldPushSelectionTables({ hasPayload: false, storedComparison: null, reportQueued: false })).toBe(false);
  });
});
