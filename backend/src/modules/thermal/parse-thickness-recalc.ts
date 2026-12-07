/**
 * 识别「把某个构造的保温层改成 X mm，算 K」这类请求。
 *
 * 客户看图集时最常见的追问就是这个，而图集只列固定档位（如 Y 型只有 30/40/50/60/70），
 * 客户想试 45、55 这种非标值时必须自己按计算器。
 * 这里只做**确定性识别**，不依赖模型：识别不出来就返回 null，交给原有逻辑。
 */

export type ThicknessRecalcIntent = {
  /** 构造编号，如 外墙D4-1 */
  code: string;
  /** 客户给的厚度数值（mm） */
  newThicknessMm: number;
  /** 客户点名的层（岩棉/真空绝热板/聚苯板…），没点名则为 null */
  layerHint: string | null;
  /** 客户说的这个数是保温板成品厚度（而不是芯材） */
  asPlateTotal: boolean;
};

/** 构造编号：客户常省略「外墙」前缀，只写 D4-1 / E1-1；屋面则是 屋面Ⅰ-P1 */
const ROOF_CODE_RE = /(屋面\s*[ⅠⅡⅢIV]+\s*-?\s*P?\d+)/;
const WALL_CODE_RE = /(?:外墙)?\s*([A-H]\d+-\d+)/i;

/** 芯材层名候选，按客户常见叫法 */
const LAYER_HINTS = ["真空绝热板", "岩棉条", "岩棉", "石墨聚苯板", "聚苯板", "保温芯板", "芯板"];

/** 厚度数值 + 单位；单位不能少，否则「K 0.30」也会被当成厚度 */
const THICKNESS_RE = /(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)/i;

/** 必须带「算/计算/K/传热系数」这类诉求词，纯查询档位不走这里 */
const CALC_ASK_RE = /算|计算|求|是多少|等于|多少|传热系数|\bK\b|K\s*值|k\s*值/i;

export function parseThicknessRecalcIntent(message: string): ThicknessRecalcIntent | null {
  const text = String(message ?? "").trim();
  if (!text || text.length > 200) return null;

  const roofMatch = ROOF_CODE_RE.exec(text);
  const wallMatch = roofMatch ? null : WALL_CODE_RE.exec(text);
  const code = roofMatch?.[1]
    ? roofMatch[1].replace(/\s+/g, "")
    : wallMatch?.[1]
      ? `外墙${wallMatch[1].toUpperCase()}`
      : null;
  if (!code) return null;

  const thicknessMatch = THICKNESS_RE.exec(text);
  if (!thicknessMatch) return null;
  const newThicknessMm = Number(thicknessMatch[1]);
  if (!Number.isFinite(newThicknessMm) || newThicknessMm < 1 || newThicknessMm > 1000) return null;

  // 没有诉求词就是单纯查档位，交给原有查询链路
  if (!CALC_ASK_RE.test(text)) return null;

  const layerHint = LAYER_HINTS.find(hint => text.includes(hint)) ?? null;
  /**
   * 「保温层/保温板 50mm」多半指成品板厚，需要先扣固定层；
   * 点名了具体材料（岩棉/真空绝热板/聚苯板）则是芯材。
   */
  const asPlateTotal = !layerHint && /保温层|保温板|板材|板厚/.test(text);

  return { code, newThicknessMm, layerHint, asPlateTotal };
}


/**
 * 宽松识别：客户没点构造编号，只说「保温厚度改成 90mm」「那厚度改成 90 mm」。
 *
 * 客户刚选完系统时，这是最自然的说法——逼他再报一遍构造编号（A1-1）等于要求说术语。
 * 这里只负责抠出厚度和「想改」的意图，构造编号由调用方从当前选型上下文补。
 * 识别不出来返回 null，不影响原有严格路径。
 */
export function parseThicknessRecalcLoose(message: string): { newThicknessMm: number } | null {
  const text = String(message ?? "").trim();
  if (!text || text.length > 200) return null;
  // 已经带构造编号的走严格路径，避免重复匹配
  if (WALL_CODE_RE.test(text) || ROOF_CODE_RE.test(text)) return null;
  const thicknessMatch = THICKNESS_RE.exec(text);
  if (!thicknessMatch) return null;
  const newThicknessMm = Number(thicknessMatch[1]);
  if (!Number.isFinite(newThicknessMm) || newThicknessMm < 1 || newThicknessMm > 1000) return null;
  /**
   * 必须有「改写」语义。单纯说「保温层厚度 80mm」是在陈述条件，不该触发重算；
   * 「改成 / 改为 / 换成 / 调到 / 按 … 算」才是要改。
   */
  /**
   * 排除「约束语义」：「保温层厚度要大于 80mm」「不低于 70mm」是在**提条件**，
   * 不是要把某个构造改成那个厚度——这类句子必须走选型，不能触发重算。
   * 实测 2026-12-01：客户首句「复合外模板保温系统 保温层厚度要大于80mm」
   * 被误判成「把构造改成 80mm」，直接回了一段重算结果。
   */
  if (/大于|小于|以上|以下|超过|不低于|不高于|至少|最少|≥|≤|>|</.test(text)) return null;
  if (!/改成|改为|换成|调到|调整为|按.*算/.test(text)) return null;
  return { newThicknessMm };
}
