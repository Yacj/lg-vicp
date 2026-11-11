import { describe, expect, it } from "vitest";
import { systemVisibleForPart } from "./geo.service.js";

describe("已发布体系按部位过滤", () => {
  const rules = [
    { systemId: "wall-only", applicationPart: "EXTERNAL_WALL" as const },
    { systemId: "any-part", applicationPart: null },
    { systemId: "roof-only", applicationPart: "ROOF" as const }
  ];

  it("没有规则或部位为空时，两个部位都能看到", () => {
    expect(systemVisibleForPart(rules, "unconfigured", "EXTERNAL_WALL")).toBe(true);
    expect(systemVisibleForPart(rules, "any-part", "ROOF")).toBe(true);
    expect(systemVisibleForPart(rules, "wall-only")).toBe(true);
  });

  it("只配置了某一部位的体系不会出现在另一个部位", () => {
    expect(systemVisibleForPart(rules, "wall-only", "EXTERNAL_WALL")).toBe(true);
    expect(systemVisibleForPart(rules, "wall-only", "ROOF")).toBe(false);
    expect(systemVisibleForPart(rules, "roof-only", "ROOF")).toBe(true);
    expect(systemVisibleForPart(rules, "roof-only", "EXTERNAL_WALL")).toBe(false);
  });
});
