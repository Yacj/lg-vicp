/**
 * 建筑类型解析（纯函数）。
 *
 * 业务分支只有两个值：RESIDENTIAL / PUBLIC（对应居住建筑与公共建筑的节能标准族）。
 * 用户怎么说、甲方怎么问，都在这里映射，**不通过字典动态增加业务类型**：
 * 字典值可被后台随时添加，一旦多出第三个值，候选过滤、报告章节、C 端二选一都会静默失配。
 *
 * 甲方口径（2026-11-03 确认）：提问方式是「你的项目在哪个城市？民用还是公共建筑？」，
 * 缺任一项都必须引导补全，不允许默认。
 */

export type BuildingTypeCode = "RESIDENTIAL" | "PUBLIC";

export type BuildingTypeResolution =
  | {
    status: "RESOLVED";
    value: BuildingTypeCode;
    /** NAME=正式名称；CUSTOMER_WORDING=甲方提问口径；ALIAS=口语/同义词 */
    matchedBy: "NAME" | "CUSTOMER_WORDING" | "ALIAS";
    /** 是否建议界面二次确认（如「办公楼」通常公共，但允许用户修正） */
    needsConfirmation: boolean;
  }
  | {
    status: "NEEDS_FOLLOW_UP";
    /** PARENT_CATEGORY=父类概念（民用建筑）；OUT_OF_SCOPE=第一版不支持（工业等）；UNKNOWN=没听懂 */
    reason: "PARENT_CATEGORY" | "OUT_OF_SCOPE" | "UNKNOWN";
    normalizedInput: string;
  };

type Rule = {
  words: readonly string[];
  value: BuildingTypeCode;
  matchedBy: "NAME" | "CUSTOMER_WORDING" | "ALIAS";
  needsConfirmation: boolean;
};

/**
 * 匹配顺序敏感：先长词后短词，避免「民用建筑」被「民用」抢先命中。
 */
const RULES: readonly Rule[] = [
  { words: ["居住建筑", "住宅建筑", "住宅楼"], value: "RESIDENTIAL", matchedBy: "NAME", needsConfirmation: false },
  { words: ["住宅", "居住"], value: "RESIDENTIAL", matchedBy: "NAME", needsConfirmation: false },
  { words: ["自己住", "自住", "自家", "老小区", "民宅", "住房"], value: "RESIDENTIAL", matchedBy: "ALIAS", needsConfirmation: false },
  // 甲方提问口径里的「民用」= 非公共那一支；正式术语「民用建筑」是父类，单独在下方拦截
  { words: ["民用"], value: "RESIDENTIAL", matchedBy: "CUSTOMER_WORDING", needsConfirmation: false },
  // 客户极简写法常只写「公共」（如「杭州 公共 外墙 0.3」），不能因此反问一遍
  { words: ["公共建筑", "公用建筑", "公建", "公共", "公用"], value: "PUBLIC", matchedBy: "CUSTOMER_WORDING", needsConfirmation: false },
  // 办公楼默认公共，但明确允许用户修正
  { words: ["办公楼", "办公", "写字楼"], value: "PUBLIC", matchedBy: "ALIAS", needsConfirmation: true },
  // 其余常见公共建筑业态：默认公共，仍需确认
  { words: ["商业", "商场", "商铺", "酒店", "旅馆", "宾馆", "学校", "院校", "教学楼", "医院", "门诊", "住院楼", "体育馆", "文化馆", "图书馆", "车站", "机场"], value: "PUBLIC", matchedBy: "ALIAS", needsConfirmation: true }
];

/** 正式术语里的父类，必须先于「民用」规则判断 */
const PARENT_CATEGORY_WORDS = ["民用建筑", "民用与工业建筑"] as const;
/** 第一版明确不支持的范围 */
const OUT_OF_SCOPE_WORDS = ["工业建筑", "厂房", "车间", "仓库", "农牧建筑", "构筑物"] as const;

export function normalizeBuildingTypeText(value: string): string {
  return value.normalize("NFKC").replace(/[\s，,。.;；]+/g, "").trim();
}

/**
 * 解析建筑类型。
 * 纯字符串判定，不做上下文推测：拿不准就返回 NEEDS_FOLLOW_UP，交给界面追问。
 */
export function resolveBuildingType(input: string | null | undefined): BuildingTypeResolution {
  const normalizedInput = normalizeBuildingTypeText(input ?? "");
  if (!normalizedInput) return { status: "NEEDS_FOLLOW_UP", reason: "UNKNOWN", normalizedInput: "" };

  for (const word of OUT_OF_SCOPE_WORDS) {
    if (normalizedInput.includes(word)) return { status: "NEEDS_FOLLOW_UP", reason: "OUT_OF_SCOPE", normalizedInput };
  }
  for (const word of PARENT_CATEGORY_WORDS) {
    if (normalizedInput.includes(word)) return { status: "NEEDS_FOLLOW_UP", reason: "PARENT_CATEGORY", normalizedInput };
  }

  // 取「最长命中词」对应的规则：「住宅建筑」优先于「住宅」，「民用建筑」已被上面的父类拦截
  let best: { rule: Rule; length: number } | undefined;
  for (const rule of RULES) {
    for (const word of rule.words) {
      if (!normalizedInput.includes(word)) continue;
      if (!best || word.length > best.length) best = { rule, length: word.length };
    }
  }
  if (!best) return { status: "NEEDS_FOLLOW_UP", reason: "UNKNOWN", normalizedInput };
  return { status: "RESOLVED", value: best.rule.value, matchedBy: best.rule.matchedBy, needsConfirmation: best.rule.needsConfirmation };
}

/**
 * 引导话术：城市与建筑类型缺一不可。
 * 口吻按「助手向客户说明」来写——先「麻烦说明」，再说「以便更好地为您推荐」，
 * 不再用「要更好地为你推荐」这种把系统诉求摆在客户面前的写法；
 * 只缺一项时也只用一句请求，不附带技术解释，避免把追问写成说明书。
 */
export function buildingTypeQuestion(missing: { city: boolean; buildingType: boolean }): string {
  if (missing.city && missing.buildingType)
    return "麻烦说明项目在哪个城市、是居住（民用住宅）还是公共建筑，以便更好地为您推荐。";
  if (missing.city)
    return "为了给您更好的推荐，麻烦说明一下项目所在的城市。";
  return "这个项目是居住（民用住宅），还是公共建筑？";
}
