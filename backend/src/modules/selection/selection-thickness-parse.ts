/**
 * 保温层厚度约束的确定性解析。
 *
 * 背景：客户提要求时不只给传热系数。安全起见常会加一句
 * 「保温层厚度大于 80mm」「保温板厚度不小于 40mm」——这是**下限**，
 * 和 K 是两个独立条件，不能互相替代。传热系数达标不代表厚度符合客户/图集要求。
 *
 * 以前这类句子在对话里被当成没有信息的话直接忽略：客户连说三遍
 * 「保温厚度要大于 80mm」，回答原地重复同一条推荐，客户会认为系统没听懂。
 *
 * 只解析明确表达的厚度约束：必须同时出现保温层主体、比较词、数值。
 * 「D1-1 保温层 20mm」这种指定档位的说法没有比较词，不算约束。
 */

export type ParsedThicknessBound = {
  /** 保温板成品厚度下限（mm） */
  minMm: number | null;
  /** 下限是否严格（「大于 80」为 true，「不小于 80」为 false） */
  minExclusive: boolean;
  /** 保温板成品厚度上限（mm） */
  maxMm: number | null;
  /** 上限是否严格 */
  maxExclusive: boolean;
  /**
   * 客户另外点名的芯材（真空绝热板 / 岩棉 / 聚苯板）厚度约束。
   *
   * 客户会说「保温板厚度不小于 40mm，其中参与节能计算的真空绝热板厚度不小于 10mm」——
   * 这是**两个不同的下限**：板厚含浆料，芯材只是中间那块板。
   * 外模板 Ⅰ 型固定层 25mm 时，板厚 40mm 对应芯材只有 15mm，
   * 所以只按板厚筛会把 10mm 芯材的档也放进来，必须单独再卡一道。
   */
  core?: {
    minMm: number | null;
    minExclusive: boolean;
    maxMm: number | null;
    maxExclusive: boolean;
  };
};

/**
 * 主体词。「厚度」是可选的：客户常说「保温层至少 60mm」，
 * 完整说法的「保温层厚度要大于 80mm」也认。中间允许夹「要/需要/必须」这类虚词。
 *
 * 单独一个「厚度」也算主体——客户常简写成「厚度大于80mm」，
 * 但要用负向后顾挡住「墙体厚度/墙厚度」，那是墙厚不是保温层厚。
 */
/** 板材类主体：约束的是保温板成品厚度（含包覆浆料） */
const PLATE_SUBJECT = String.raw`(?:(?:保温层|保温板|保温)(?:的)?(?:总)?(?:厚度)?|(?<!墙)(?<!体)厚度)`;
/** 芯材类主体：约束的是中间那块绝热板本身，不含浆料 */
const CORE_SUBJECT = String.raw`(?:(?:真空绝热板|岩棉条?|石墨聚苯板|聚苯板|石墨板|EPS板|芯材|绝热板)(?:的)?(?:厚度)?)`;
const FILLER = String.raw`(?:要|需要|必须|应该|应|控制在|做到)?`;
/**
 * 区间写法：「保温层厚度 60 到 90」「60~90mm」「在 60 和 90 之间」。
 * 以前只认单边比较词，客户说区间时整句抽不到，厚度约束等于没提——
 * 实测「60 到 90 之间」仍会推荐 55mm。
 */
const RANGE_DASH = String.raw`${FILLER}\s*(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)?\s*(?:到|至|~|～|—|–|-)\s*(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)?`;
const RANGE_BETWEEN = String.raw`(?:在)?\s*(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)?\s*(?:和|与)\s*(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)?\s*(?:之间|以内|范围内)`;
/**
 * 运算符必须带「不」的负向断言：否则「不小于 80」里的「小于」
 * 会被当成上限、「不大于 100」里的「大于」会被当成下限，
 * 两个约束直接互相颠倒（实测会把「不低于50、不大于100」读成「不低于100、不大于50」）。
 */
const MIN_OP = String.raw`(?:大于等于|不小于|不低于|至少|(?<!不)大于|(?<!不)超过|(?<!不)高于|≥|>=|(?<!不)>|＞)`;
const MAX_OP = String.raw`(?:小于等于|不大于|不超过|不高于|至多|(?<!不)小于|(?<!不)低于|≤|<=|(?<!不)<|＜)`;
const EXACT_OP = String.raw`(?:等于|恰好为|刚好是|正好是|(?<![<>≤≥=])=(?!=)|＝)`;
const NUM = String.raw`(\d{1,4}(?:\.\d+)?)\s*(?:mm|毫米)?`;
const STRICT_MIN = String.raw`^(?:大于|超过|高于|>|＞)$`;
const STRICT_MAX = String.raw`^(?:小于|低于|<|＜)$`;

/** 合理区间：低于 3mm 或高于 1000mm 的多半不是保温层厚度（可能是墙厚、洞口尺寸） */
const PLAUSIBLE_MIN = 3;
const PLAUSIBLE_MAX = 1000;

/**
 * 客户主动撤销厚度要求：「厚度不用管了」「不限厚度」「把厚度要求去掉」。
 *
 * 与「这一句没提厚度」必须分开：没提不等于取消，否则客户说过一次 >40mm，
 * 后面只改 K 的那句话就会把厚度悄悄清掉。只有明确说了不要，才清。
 *
 * 只认这几种完整说法，避免误伤比较句：「不小于 40」里的「不小于」不是「不限」。
 */
const CLEAR_PATTERNS = [
  /(?:不限|不用管|不用考虑|不需要考虑|没(?:有)?要求|不做要求|取消|去掉|不管|不看)[^。；;\n]{0,4}厚度/,
  /厚度[^。；;\n]{0,4}(?:不限|不用管|不用考虑|不需要考虑|没(?:有)?要求|不做要求|取消|不管|不看|去掉)/
];

export function clearsThicknessBound(message: string): boolean {
  const text = String(message ?? "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  return CLEAR_PATTERNS.some(pattern => pattern.test(text));
}

/**
 * 从主体词往后截取「同一处讨论」的窗口。
 * 上下限常写成「不低于50mm，且不大于100mm」，所以要跨逗号；
 * 但遇到墙体/洞口等别的尺寸描述就立刻截断，避免把「墙体厚度大于200mm」吃进来。
 */
const WINDOW_STOP = /。|；|;|墙体|墙厚|洞口|门窗|窗台|女儿墙|梁|柱|楼板|层高/;

export function parseThicknessBound(message: string): ParsedThicknessBound | null {
  const text = String(message ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  const result: ParsedThicknessBound = { minMm: null, minExclusive: false, maxMm: null, maxExclusive: false };
  const core: NonNullable<ParsedThicknessBound["core"]> = { minMm: null, minExclusive: false, maxMm: null, maxExclusive: false };

  for (const [pattern, target] of [[PLATE_SUBJECT, result], [CORE_SUBJECT, core]] as const) {
    for (const subject of text.matchAll(new RegExp(pattern, "gi"))) {
      const start = subject.index ?? 0;
      const rest = text.slice(start);
      const stopAt = rest.search(WINDOW_STOP);
      const window = stopAt > 0 ? rest.slice(0, stopAt) : rest;

      collectMin(window, target);
      collectMax(window, target);
      collectExact(window, target);
      collectRange(window, target);
      collectSuffixBound(window, target);
    }
  }

  if (core.minMm != null || core.maxMm != null) result.core = core;
  return result.minMm == null && result.maxMm == null && !result.core ? null : result;
}

/**
 * 后置写法：「80 以上」「60 以下」「不少于 80」的口语版。
 * 比较词在数字后面，前面那三个收集器都抓不到。
 */
function collectSuffixBound(window: string, result: ParsedThicknessBound) {
  const above = new RegExp(String.raw`${NUM}\s*(?:以上|及以上|往上)`, "gi");
  for (const match of window.matchAll(above)) {
    const value = Number(match[1]);
    if (!plausible(value)) continue;
    if (result.minMm == null || value > result.minMm) {
      result.minMm = value;
      result.minExclusive = false;
    }
  }
  const below = new RegExp(String.raw`${NUM}\s*(?:以下|及以下|以内|往下)`, "gi");
  for (const match of window.matchAll(below)) {
    const value = Number(match[1]);
    if (!plausible(value)) continue;
    if (result.maxMm == null || value < result.maxMm) {
      result.maxMm = value;
      result.maxExclusive = false;
    }
  }
}

/**
 * 区间写法直接给出上下限：「60 到 90」「60~90」「在 60 和 90 之间」。
 * 两个数取小者为下限、大者为上限，两端都按包含处理（客户说区间时通常就是这个意思）。
 */
function collectRange(window: string, result: ParsedThicknessBound) {
  for (const pattern of [RANGE_DASH, RANGE_BETWEEN]) {
    const regex = new RegExp(pattern, "gi");
    for (const match of window.matchAll(regex)) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      if (!plausible(a) || !plausible(b) || a === b) continue;
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      if (result.minMm == null || low > result.minMm) {
        result.minMm = low;
        result.minExclusive = false;
      }
      if (result.maxMm == null || high < result.maxMm) {
        result.maxMm = high;
        result.maxExclusive = false;
      }
    }
  }
}

function collectExact(window: string, result: ParsedThicknessBound) {
  const pattern = new RegExp(String.raw`${EXACT_OP}\s*${FILLER}\s*${NUM}`, "gi");
  for (const match of window.matchAll(pattern)) {
    const value = Number(match[1]);
    if (!plausible(value)) continue;
    result.minMm = value;
    result.minExclusive = false;
    result.maxMm = value;
    result.maxExclusive = false;
  }
}

function collectMin(window: string, result: ParsedThicknessBound) {
  const pattern = new RegExp(String.raw`${MIN_OP}\s*${FILLER}\s*${NUM}`, "gi");
  for (const match of window.matchAll(pattern)) {
    const value = Number(match[1]);
    if (!plausible(value)) continue;
    const operator = new RegExp(MIN_OP).exec(match[0])?.[0] ?? "";
    // 同一处出现多个下限时取更严的那个，宁可要求更厚
    if (result.minMm == null || value > result.minMm) {
      result.minMm = value;
      result.minExclusive = new RegExp(STRICT_MIN).test(operator);
    }
  }
}

function collectMax(window: string, result: ParsedThicknessBound) {
  const pattern = new RegExp(String.raw`${MAX_OP}\s*${FILLER}\s*${NUM}`, "gi");
  for (const match of window.matchAll(pattern)) {
    const value = Number(match[1]);
    if (!plausible(value)) continue;
    const operator = new RegExp(MAX_OP).exec(match[0])?.[0] ?? "";
    if (result.maxMm == null || value < result.maxMm) {
      result.maxMm = value;
      result.maxExclusive = new RegExp(STRICT_MAX).test(operator);
    }
  }
}

function plausible(value: number) {
  return Number.isFinite(value) && value >= PLAUSIBLE_MIN && value <= PLAUSIBLE_MAX;
}

/** 厚度是否满足约束（用于候选过滤，与 K 判定彼此独立） */
export function meetsThicknessBound(thicknessMm: number, bound: ParsedThicknessBound | null | undefined): boolean {
  if (!bound) return true;
  return withinOneBound(thicknessMm, bound);
}

/** 单组上下限判定（板厚或芯材各自用一次） */
export function withinOneBound(
  value: number,
  bound: { minMm: number | null; minExclusive: boolean; maxMm: number | null; maxExclusive: boolean } | null | undefined
): boolean {
  if (!bound) return true;
  if (bound.minMm != null) {
    if (bound.minExclusive ? value <= bound.minMm : value < bound.minMm) return false;
  }
  if (bound.maxMm != null) {
    if (bound.maxExclusive ? value >= bound.maxMm : value > bound.maxMm) return false;
  }
  return true;
}

/** 约束的人话描述，用于回答里回显「按你要求的厚度 > 80mm 筛过了」 */
export function describeThicknessBound(bound: ParsedThicknessBound | null | undefined): string {
  if (!bound) return "";
  const parts: string[] = [];
  if (bound.minMm != null && bound.maxMm != null && bound.minMm === bound.maxMm && !bound.minExclusive && !bound.maxExclusive) {
    parts.push(`厚度 = ${bound.minMm}mm`);
  } else {
    if (bound.minMm != null) parts.push(`厚度 ${bound.minExclusive ? ">" : "≥"} ${bound.minMm}mm`);
    if (bound.maxMm != null) parts.push(`厚度 ${bound.maxExclusive ? "<" : "≤"} ${bound.maxMm}mm`);
  }
  if (bound.core?.minMm != null) parts.push(`真空绝热板 ${bound.core.minExclusive ? ">" : "≥"} ${bound.core.minMm}mm`);
  if (bound.core?.maxMm != null) parts.push(`真空绝热板 ${bound.core.maxExclusive ? "<" : "≤"} ${bound.core.maxMm}mm`);
  return parts.join("，");
}
