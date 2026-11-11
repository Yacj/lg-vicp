import "dotenv/config";
import { describe, expect, it } from "vitest";
import { isExplicitReportRequest } from "./ai-generation.service.js";

/**
 * 线上事故：客户刚被问「要现在出方案报告吗」，回「行 给我看看报告」，
 * 系统把整句当成普通提问（goal=REFERENCE_DETAIL），又把推荐语念了一遍，
 * 客户看着像卡住了。原因是原来只认「出报告/生成报告」，且整句必须只有一个「行」。
 */
describe("客户要不要报告", () => {
  it("「行 给我看看报告」这类承接+观看的说法要认得", () => {
    expect(isExplicitReportRequest("行 给我看看报告")).toBe(true);
    expect(isExplicitReportRequest("给我看看报告")).toBe(true);
    expect(isExplicitReportRequest("报告看一下")).toBe(true);
  });

  it("动手型说法照旧认", () => {
    expect(isExplicitReportRequest("出报告")).toBe(true);
    expect(isExplicitReportRequest("生成一份方案报告")).toBe(true);
    expect(isExplicitReportRequest("做份报告发我")).toBe(true);
  });

  it("在问报告里的内容，不是要生成", () => {
    expect(isExplicitReportRequest("报告里那几个档位分别是什么")).toBe(false);
    expect(isExplicitReportRequest("好的，报告中的传热系数怎么算的")).toBe(false);
  });

  it("明确说不要报告时不能反过来生成", () => {
    expect(isExplicitReportRequest("先不用报告")).toBe(false);
    expect(isExplicitReportRequest("行 报告先别出")).toBe(false);
  });

  it("普通选型提问不误判", () => {
    expect(isExplicitReportRequest("看看岩棉板")).toBe(false);
    expect(isExplicitReportRequest("当量")).toBe(false);
  });
});
