/**
 * 报告名称生成规则（唯一实现，前后端都走这一份）。
 *
 * 以前所有方案报告都叫「保温系统方案报告」，客户在报告列表里根本分不清是哪份；
 * 这里按「谁 + 哪 + 哪个部位 + 用了什么体系」拼一个能区分、又不会太长的名字：
 *
 *   滨江花园项目外墙保温系统方案报告（I型VICP预制混凝土保温外墙板）
 *   南京市公共建筑外墙保温系统方案报告（2套体系）
 *   南京市屋面保温系统方案报告
 *
 * 规则要点：
 * 1. 主体优先用项目名；没有项目时用「城市 + 建筑类型」，标题里不写气候区（列表太挤）。
 * 2. 部位写外墙 / 屋面；缺失就不写，不能编。
 * 3. 体系只写名字（单套）或「N 套体系」（多套），不把一长串型号堆进标题。
 * 4. 超过长度上限直接截断加省略号，保证列表里一行放得下。
 */
export const SOLUTION_REPORT_TITLE_SUFFIX = "保温系统方案报告";
export const SOLUTION_REPORT_TITLE_MAX = 60;

const PART_LABEL: Record<string, string> = { EXTERNAL_WALL: "外墙", ROOF: "屋面" };
const BUILDING_LABEL: Record<string, string> = { PUBLIC: "公共建筑", RESIDENTIAL: "居住建筑" };

/** 地区编码可能是「江苏-南京市」这种复合写法，取城市部分；顺带去掉气候区括注。 */
export function reportTitleCity(input: { regionCode?: string | null, regionName?: string | null }): string {
  const raw = String(input.regionName ?? "").trim();
  const stripped = raw.replace(/[（(][^（）()]*[）)]/g, "").trim();
  if (stripped) return stripped;
  const code = String(input.regionCode ?? "").trim();
  if (!code) return "";
  const tail = code.split(/[-—/]/).pop() ?? code;
  return tail.replace(/[（(][^（）()]*[）)]/g, "").trim();
}

export function buildSolutionReportTitle(input: {
  projectName?: string | null;
  regionCode?: string | null;
  regionName?: string | null;
  buildingType?: string | null;
  applicationPart?: string | null;
  systemNames?: ReadonlyArray<string | null | undefined> | null;
}): string {
  const project = String(input.projectName ?? "").trim();
  const city = reportTitleCity(input);
  const building = BUILDING_LABEL[String(input.buildingType ?? "")] ?? "";
  const subject = project || `${city}${building}`;
  const part = PART_LABEL[String(input.applicationPart ?? "")] ?? "";
  const systems = [...new Set((input.systemNames ?? []).map(name => String(name ?? "").trim()).filter(Boolean))];
  const systemText = systems.length === 0 ? "" : systems.length === 1 ? systems[0]! : `${systems.length}套体系`;
  const base = `${subject}${part}${SOLUTION_REPORT_TITLE_SUFFIX}`;
  const title = systemText ? `${base}（${systemText}）` : base;
  return title.length > SOLUTION_REPORT_TITLE_MAX ? `${title.slice(0, SOLUTION_REPORT_TITLE_MAX - 1)}…` : title;
}

/** 客户自己改过的名字：只做长度与空白收敛，不改写内容。 */
export function normalizeSolutionReportTitle(value: unknown): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > SOLUTION_REPORT_TITLE_MAX ? text.slice(0, SOLUTION_REPORT_TITLE_MAX) : text;
}
