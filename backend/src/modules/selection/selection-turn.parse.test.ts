import "dotenv/config";
import { describe, expect, it } from "vitest";
import { formatChoiceList, matchSystemsByPickedNames, messageMentionsAnySystem, ordinalsInMessage, systemNamesInList } from "./selection-turn.service.js";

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

const SYSTEMS = [
  { id: "s1", name: "I型VICP复合外模板保温系统" },
  { id: "s2", name: "Ⅱ型VICP复合外模板保温系统" },
  { id: "s3", name: "Ⅲ型VICP复合外模板保温系统" },
  { id: "s4", name: "Y型VICP复合外模板保温系统" },
  { id: "s5", name: "G型VICP复合外模板保温系统" },
  { id: "s6", name: "CB型VICP复合外模板保温系统" },
  { id: "s7", name: "超低能耗用Y型VICP复合外模板保温系统" },
  { id: "s8", name: "超低能耗用G型VICP复合外模板保温系统" }
];

/** 真实翻车文本：8 项清单后面紧跟一句「说名称或序号都行…」 */
const LISTING = `您说的是这几套里的哪些？

1. I型VICP复合外模板保温系统
2. Ⅱ型VICP复合外模板保温系统
3. Ⅲ型VICP复合外模板保温系统
4. Y型VICP复合外模板保温系统
5. G型VICP复合外模板保温系统
6. CB型VICP复合外模板保温系统
7. 超低能耗用Y型VICP复合外模板保温系统
8. 超低能耗用G型VICP复合外模板保温系统

说名称或序号都行，想全看就说「都要」。`;

describe("清单末项不能被尾巴那句话吃掉", () => {
  it("清单最后一项也要解析出来（旧实现漏掉第 8 项）", () => {
    const list = systemNamesInList(LISTING);
    expect(list).toHaveLength(8);
    expect(list[7]).toBe("超低能耗用G型VICP复合外模板保温系统");
  });

  it("中间缺号时保留占位，不让后面的序号前移", () => {
    const list = systemNamesInList("1. 甲类保温系统\n3. 丙类保温系统\n说名字也行");
    expect(list).toEqual(["甲类保温系统", "", "丙类保温系统"]);
  });

  it("正文里的小数（厚度 1.5mm）不会被误当成序号", () => {
    const list = systemNamesInList("1. 甲类保温系统、厚度 1.5mm 说明\n2. 乙类保温系统");
    expect(list).toEqual(["甲类保温系统、厚度 1.5mm 说明", "乙类保温系统"]);
  });

  it("同一行写的清单也能兜底解析", () => {
    expect(systemNamesInList("1. 甲类保温系统、2. 乙类保温系统")).toEqual(["甲类保温系统", "乙类保温系统"]);
  });
});

describe("按序号选的体系不能带上「基础型号」", () => {
  it("「第七个和第八个」只取超低能耗的两套，普通 Y/G 型不能被捎带", () => {
    const list = systemNamesInList(LISTING);
    const picked = ordinalsInMessage("第七个和第八个").map(index => list[index - 1]);
    expect(picked).toEqual(["超低能耗用Y型VICP复合外模板保温系统", "超低能耗用G型VICP复合外模板保温系统"]);
    expect(matchSystemsByPickedNames(picked, SYSTEMS).map(item => item.id)).toEqual(["s7", "s8"]);
  });

  it("名字里的 VIPC/VICP 错字与全角罗马数字不影响同名判断", () => {
    expect(matchSystemsByPickedNames(["超低能耗用G型VIPC复合外模板保温系统"], SYSTEMS).map(item => item.id)).toEqual(["s8"]);
    expect(matchSystemsByPickedNames(["III型VICP复合外模板保温系统"], SYSTEMS).map(item => item.id)).toEqual(["s3"]);
  });
});

describe("系统词/别名/构造编号跨轮防误清", () => {
  it("现浇混凝土、构造编号等能识别为已点名系统，纯城市或纯部位条件不误认", () => {
    expect(messageMentionsAnySystem("山东、民用建筑、K0.28、现浇混凝土保温系统，保温层厚度大于70mm")).toBe(true);
    expect(messageMentionsAnySystem("D4-1")).toBe(true);
    expect(messageMentionsAnySystem("选外墙D4-1")).toBe(true);
    expect(messageMentionsAnySystem("青岛")).toBe(false);
    expect(messageMentionsAnySystem("芜湖 民用 外墙 k0.5 当量")).toBe(false);
  });
});
