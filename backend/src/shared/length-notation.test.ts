import { expect, it } from "vitest";
import { normalizeLengthNotation } from "./length-notation.js";
import { parseThermalThicknessMessage } from "../modules/thermal/thermal-lookup-thickness.js";
it.each([["二十公分", "200mm"], ["三点五厘米", "35mm"], ["2.5cm", "25mm"], ["一百零二毫米", "102mm"],
  ["一百二毫米", "一百二毫米"], ["负三厘米", "负三厘米"], ["-2cm", "-2cm"],
  ["一型的热阻三点五", "一型的热阻三点五"]])("%s只归一明确长度", (source, expected) => {
  expect(normalizeLengthNotation(source!)).toBe(expected);
});
it("单位换算保留比较关系及多条件，不改变热工指标值", () => {
  expect(parseThermalThicknessMessage("厚度小于三点五厘米，K小于0.5", {}, 2).query).toMatchObject({ thicknessMax: 35, thicknessMaxExclusive: true });
  expect(normalizeLengthNotation("墙厚二十公分，K0.5")).toBe("墙厚200mm,K0.5");
});
