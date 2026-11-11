import { expect, it } from "vitest";
import { comparisonCountMatches } from "./comparison-count.js";
it("比较数量来自封闭数量证据，不能用板厚或指标数值代替", () => {
  for (const [text, count] of [["K最低的两种", 2], ["热阻最高的三套", 3], ["前4个", 4]] as const)
    expect(comparisonCountMatches(text, count)).toBe(true);
  for (const text of ["K0.2", "25mm", "最低", "2个还是3个", "前20套"])
    expect(comparisonCountMatches(text, 2)).toBe(false);
});
