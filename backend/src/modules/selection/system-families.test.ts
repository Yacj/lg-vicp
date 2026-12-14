import { describe, expect, it } from "vitest";
import {
  explicitSpecClassIn,
  formworkAliasNote,
  groupSystemsByFamily,
  matchFamilyByText,
  pickDefaultSystemInFamily,
  pickRecommendedSystemsInFamily,
  resolveFamilyChoice,
  systemFamilyOptions,
  unassignedSystems
} from "./system-families.js";
import { matchPublishedSystems } from "./selection-system-match.js";

/** 线上真实发布的 34 条体系名（2026-11 快照），用来守住“每条都归得进某个总系统” */
const PUBLISHED = [
  "CB型VICP复合外模板保温系统",
  "G型VICP复合外模板保温系统",
  "Ⅲ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
  "Ⅲ型VICP复合保温装饰板保温系统",
  "Ⅲ型VICP复合加气混凝土板墙体系统",
  "Ⅲ型VICP复合外模板保温系统",
  "Ⅲ型VICP屋面保温系统",
  "Ⅲ型VICP薄抹灰外保温系统",
  "Ⅲ型VICP预制混凝土保温外墙板",
  "Ⅲ型VICP预制混凝土夹心外墙板",
  "Ⅲ型超低能耗建筑用VICP薄抹灰外保温系统",
  "Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
  "Ⅱ型VICP复合保温装饰板保温系统",
  "Ⅱ型VICP复合加气混凝土板墙体系统",
  "Ⅱ型VICP复合外模板保温系统",
  "Ⅱ型VICP屋面保温系统",
  "Ⅱ型VICP薄抹灰外保温系统",
  "Ⅱ型VICP预制混凝土保温外墙板",
  "Ⅱ型VICP预制混凝土夹心外墙板",
  "Ⅱ型超低能耗建筑用VICP薄抹灰外保温系统",
  "I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
  "I型VICP复合保温装饰板保温系统",
  "I型VICP复合加气混凝土板墙体系统",
  "I型VICP复合外模板保温系统",
  "Ⅰ型VICP屋面保温系统",
  "I型VICP薄抹灰外保温系统",
  "I型VICP预制混凝土保温外墙板",
  "I型VICP预制混凝土夹心外墙板",
  "I型超低能耗建筑用VICP薄抹灰外保温系统",
  "VICP复合保温板外墙",
  "VICP金属面夹芯板系统",
  "Y型VICP复合外模板保温系统",
  "超低能耗用G型VICP复合外模板保温系统",
  "超低能耗用Y型VICP复合外模板保温系统"
];

const systems = PUBLISHED.map((name, index) => ({ id: `sys-${index}`, name }));

describe("总系统归并", () => {
  it("线上 34 条体系都能归进总系统，没有漏网的", () => {
    expect(unassignedSystems(PUBLISHED)).toEqual([]);
  });

  it("十三个总系统都能列出选项，ID 不重复（含外贴热固、AA 板 Y/G 型、AB 板 CB 型）", () => {
    const options = systemFamilyOptions();
    expect(options.length).toBe(13);
    expect(new Set(options.map(item => item.key)).size).toBe(13);
    expect(options.every(item => item.label && item.hint)).toBe(true);
  });

  it("按族归并后成员数加起来等于 34（没有一套被两个族抢走）", () => {
    const grouped = groupSystemsByFamily(systems);
    const total = grouped.reduce((sum, item) => sum + item.systems.length, 0);
    expect(total).toBe(PUBLISHED.length);
  });
});

describe("默认型号：I 型优先，III 型不推荐", () => {
  it("薄抹灰默认取纯薄抹灰 I 型，不取‘复合保温板外贴’那套", () => {
    expect(pickDefaultSystemInFamily("thin-plaster", systems)?.name).toBe("I型VICP薄抹灰外保温系统");
  });

  it("复合外模板默认 I 型，不会给 Y/G/CB 或超低能耗型号", () => {
    expect(pickDefaultSystemInFamily("formwork", systems)?.name).toBe("I型VICP复合外模板保温系统");
  });

  it("屋面默认 I 型（库里写作 Ⅰ 型）", () => {
    expect(pickDefaultSystemInFamily("roof", systems)?.name).toBe("Ⅰ型VICP屋面保温系统");
  });

  it("只有一个成员的族直接用那套", () => {
    expect(pickDefaultSystemInFamily("metal-sandwich", systems)?.name).toBe("VICP金属面夹芯板系统");
    expect(pickDefaultSystemInFamily("composite-panel-wall", systems)?.name).toBe("VICP复合保温板外墙");
  });
});

describe("客户说了什么总系统", () => {
  it("卡片点选的完整名称能精确认到对应族（超低能耗薄抹灰与外贴热固不能被普通薄抹灰抢走）", () => {
    expect(matchFamilyByText("VICP薄抹灰外保温系统")?.key).toBe("thin-plaster");
    expect(matchFamilyByText("VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统")?.key).toBe("composite-eps-thin-plaster");
    expect(matchFamilyByText("超低能耗建筑用VICP薄抹灰外保温系统")?.key).toBe("ultra-thin-plaster");
    expect(matchFamilyByText("VICP复合外模板保温系统")?.key).toBe("formwork");
    expect(matchFamilyByText("VICP屋面保温系统")?.key).toBe("roof");
  });

  it("外贴热固复合聚苯板独立成族，推荐返回外贴 I/II 型而非普通薄抹灰", () => {
    const recs = pickRecommendedSystemsInFamily("composite-eps-thin-plaster", systems).map(item => item.name);
    expect(recs).toEqual([
      "I型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
      "Ⅱ型VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统"
    ]);
  });

  it("口语说法也能认（薄抹灰 / 装饰板 / 外模板 / 加气块）", () => {
    expect(matchFamilyByText("做薄抹灰")?.key).toBe("thin-plaster");
    expect(matchFamilyByText("用装饰板吧")?.key).toBe("decor-board");
    expect(matchFamilyByText("现浇免拆模板")?.key).toBe("formwork");
    expect(matchFamilyByText("基层是加气块")?.key).toBe("aac-wall");
  });

  it("型号只在客户明确说的时候才认，三型/一型这种中文说法也认", () => {
    expect(explicitSpecClassIn("复合外模板三型")).toBe("III型");
    expect(explicitSpecClassIn("要 II 型")).toBe("II型");
    expect(explicitSpecClassIn("用Y型")).toBe("Y型");
    expect(explicitSpecClassIn("薄抹灰")).toBeNull();
  });
});

describe("族 + 型号收敛成一套", () => {
  it("只说总系统：收敛到默认 I 型，不会把同族 6 套都选上", () => {
    const family = matchFamilyByText("薄抹灰")!;
    const resolution = resolveFamilyChoice(family, systems, explicitSpecClassIn("薄抹灰"));
    expect(resolution.chosen?.name).toBe("I型VICP薄抹灰外保温系统");
    expect(resolution.candidates.length).toBeGreaterThan(1);
  });

  it("明确点名三型：给 III 型那套", () => {
    const message = "复合外模板三型";
    const family = matchFamilyByText(message)!;
    const resolution = resolveFamilyChoice(family, systems, explicitSpecClassIn(message));
    expect(resolution.chosen?.name).toBe("Ⅲ型VICP复合外模板保温系统");
  });

  it("点名特殊型号：Y 型和超低能耗用 G 型都要认得出", () => {
    const yMessage = "复合外模板Y型";
    expect(resolveFamilyChoice(matchFamilyByText(yMessage)!, systems, explicitSpecClassIn(yMessage)).chosen?.name)
      .toBe("Y型VICP复合外模板保温系统");
    const gMessage = "超低能耗用G型复合外模板";
    expect(resolveFamilyChoice(matchFamilyByText(gMessage)!, systems, explicitSpecClassIn(gMessage)).chosen?.name)
      .toBe("超低能耗用G型VICP复合外模板保温系统");
  });
});

describe("现浇混凝土等标准术语映射与未收录系统防串味", () => {
  it("现浇混凝土/结构一体化/大模内置映射到复合外模板族，并给出标准术语提示", () => {
    const msg = "山东、民用建筑、K0.28、现浇混凝土保温系统，保温层厚度大于70mm";
    expect(matchFamilyByText(msg)?.key).toBe("formwork");
    expect(formworkAliasNote(msg)).toContain("VICP复合外模板保温系统");
    expect(formworkAliasNote("I型VICP复合外模板保温系统")).toBeNull();
  });

  it("未收录的 XX保温系统 不能因公共后缀「保温系统」或「混凝土保温」误匹配到现有体系", () => {
    expect(matchPublishedSystems("山东、民用建筑、K0.28、聚氨酯保温系统，保温层厚度大于70mm", systems)).toEqual([]);
    expect(matchPublishedSystems("现浇混凝土保温系统", systems)).toEqual([]);
  });
});
