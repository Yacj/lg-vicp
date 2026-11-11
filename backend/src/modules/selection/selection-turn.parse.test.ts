import "dotenv/config";
import { describe, expect, it } from "vitest";
import { formatChoiceList, ordinalsInMessage } from "./selection-turn.service.js";

/**
 * 客户按上一轮清单报序号。真实翻车案例：
 * 助手列了 9 套薄抹灰（只显示了 8 套），客户回「1 2 3型的」想选前三套，
 * 解析只认到 1、2 两套，后面按两套算，报表也少一套。
 */
describe("按清单序号选择", () => {
  it("「1 2 3型的」三个序号共享一个「型」字也要全部认出来", () => {
    expect(ordinalsInMessage("1 2 3型的").sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(ordinalsInMessage("1、2、3型").sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(ordinalsInMessage("1和2和3型").sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it("单个「3型」仍当作清单第 3 项，空格分隔的号码也认得", () => {
    expect(ordinalsInMessage("3型")).toEqual([3]);
    expect(ordinalsInMessage("7和8").sort((a, b) => a - b)).toEqual([7, 8]);
    expect(ordinalsInMessage("第二个")).toEqual([2]);
  });

  it("型号里的数字不会被误当成序号", () => {
    // 只说「Ⅲ型」是清单第 3 项；但「用Ⅲ型板」这种带上下文的不是序号场景
    expect(ordinalsInMessage("Ⅲ型")).toEqual([3]);
    expect(ordinalsInMessage("0.3")).toEqual([]);
  });
});

describe("候选清单渲染", () => {
  const nine = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];

  it("9 套就列 9 套，不再出现「这里列前 8 套」这种看不懂的括注", () => {
    const text = formatChoiceList(nine);
    expect(text).toContain("9. I");
    expect(text).not.toContain("这里列前");
  });

  it("超过 12 套才提示还有几套没列出，并给出替代说法", () => {
    const many = Array.from({ length: 15 }, (_, index) => `S${index + 1}`);
    const text = formatChoiceList(many);
    expect(text).toContain("12. S12");
    expect(text).not.toContain("13. S13");
    expect(text).toContain("还有 3 套没列出来");
    expect(text).toContain("说名称或序号都行");
  });

  it("重复名称去重，空值不占号", () => {
    const text = formatChoiceList(["A", "A", " ", "B"]);
    expect(text.startsWith("1. A\n2. B")).toBe(true);
  });
});
