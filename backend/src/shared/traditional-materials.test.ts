import { describe, expect, it } from "vitest";
import { filterTraditionalMaterialsByMessage, TRADITIONAL_MATERIALS } from "./traditional-materials.js";

describe("filterTraditionalMaterialsByMessage", () => {
  it("未点名具体材料时返回全部 5 种传统材料", () => {
    expect(filterTraditionalMaterialsByMessage(TRADITIONAL_MATERIALS, "材料对比")).toHaveLength(5);
    expect(filterTraditionalMaterialsByMessage(TRADITIONAL_MATERIALS, "对比一下")).toHaveLength(5);
  });

  it("点名单个材料时只返回该材料", () => {
    const res = filterTraditionalMaterialsByMessage(TRADITIONAL_MATERIALS, "和 岩棉 对比下");
    expect(res.map(item => item.id)).toEqual(["trad-rock-wool"]);
  });

  it("点名多个材料时只返回被点名的材料", () => {
    const res = filterTraditionalMaterialsByMessage(TRADITIONAL_MATERIALS, "看看 岩棉 热固 对比数据");
    expect(res.map(item => item.id)).toEqual(["trad-rock-wool", "trad-g-phenolic"]);
  });
});
