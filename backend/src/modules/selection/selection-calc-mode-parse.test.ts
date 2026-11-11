import { describe, expect, it } from "vitest";
import { parseExplicitCalculationMode } from "./selection-calc-mode-parse.js";

describe("parseExplicitCalculationMode", () => {
  it("只提当量就是当量", () => {
    expect(parseExplicitCalculationMode("按当量计算")).toBe("EQUIVALENT");
    expect(parseExplicitCalculationMode("用当量吧")).toBe("EQUIVALENT");
  });

  it("只提分层就是分层", () => {
    expect(parseExplicitCalculationMode("按分层算")).toBe("LAYERED");
  });

  it("两者同时出现时不判，交回澄清", () => {
    expect(parseExplicitCalculationMode("当量还是分层？")).toBeNull();
    expect(parseExplicitCalculationMode("当量比分层薄多少")).toBeNull();
  });

  it("否定说法不算选择", () => {
    expect(parseExplicitCalculationMode("不用当量")).toBeNull();
    expect(parseExplicitCalculationMode("别按分层")).toBeNull();
  });

  it("没提就不判", () => {
    expect(parseExplicitCalculationMode("外墙 K 不超过 0.30")).toBeNull();
  });
});
