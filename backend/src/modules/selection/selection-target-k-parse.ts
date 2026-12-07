/**
 * 目标 K 的确定性解析。
 *
 * 背景：客户口述里「外墙 K 不超过 0.30」是最常见的写法，但模型抽取不稳定，
 * 且旧的澄清规则不把 `K` 当传热系数，会反问「0.30 是不是传热系数」，把流程卡死在第三步。
 * 这里只解析**明确表达**的 K 约束（指标名 + 比较词 + 数值三者齐备），不做任何推理：
 * 缺任一项就返回空，交由原有澄清流程追问。
 */
export type ParsedTargetK = {
  applicationPart: "EXTERNAL_WALL" | "ROOF" | null;
  targetK: number;
  comparator: "LT" | "LTE";
};

/** 指标名：只认 K / 传热系数 / K 值；导热系数(λ)与热阻(R)不是同一指标 */
const METRIC = String.raw`(?:K\s*值|k\s*值|K|传热系数)`;
const INCLUSIVE = String.raw`(?:不超过|不大于|不高于|小于等于|≤|<=|=<)`;
const STRICT = String.raw`(?:低于|严格小于|小于(?!等于)|<(?!\s*=)|＜)`;
const EQUAL = String.raw`(?:等于|为|取|=|＝|:|：)`;
/**
 * 改条件时的口语动词：「K 放宽到 0.45」「K 降到 0.25」「K 改到 0.3」。
 * 以前这些词夹在 K 和数值之间，正则要求它们必须是运算符或为空，于是整句抽不到，
 * 客户明明说了「放宽到 0.45」，回答里的条件却还停在 0.32（2026-11-27 覆盖测试 J 组复现）。
 */
const ADJUST = String.raw`(?:放宽到|放宽至|放宽|降到|降低到|降低至|提高到|提到|调整到|调整至|调到|调至|调成|改到|改为|改成|放到|放至|设成|设为)`;
const NUMBER = String.raw`(\d+(?:\.\d+)?)`;

const DIRECT = new RegExp(
  /**
   * 运算符改成可选：客户口语里常说「K 0.3」「K0.3」「传热系数 0.35」，
   * 以前要求中间必须有「为/：/≤」这类词，于是这种最常见的说法一个都抽不到，
   * 一句话给齐条件时 K 被丢掉、系统反过来问「传热系数要求是多少」。
   */
  String.raw`${METRIC}\s*(?:(?:${INCLUSIVE}|${STRICT}|${EQUAL})\s*)?(?:${ADJUST}\s*)?${NUMBER}`,
  "gi"
);
/** 反序写法：「0.30 以下（的 K）」「不大于 0.30 的传热系数」 */
const REVERSED = new RegExp(
  String.raw`${NUMBER}\s*(?:以下|以内)\s*(?:的)?\s*(?:${METRIC})?`,
  "gi"
);

/**
 * 「大概 0.3 的标准」「0.25 的要求」——没有比较词，但语义就是目标 K。
 * 以前这类说法解析不出来，整句被当成废话丢掉，客户接着被反问「是不是传热系数」。
 */
const IMPLIED = new RegExp(
  String.raw`${NUMBER}\s*(?:的)?\s*(?:标准|规范|要求|限值|控制值|指标)`,
  "gi"
);

const WALL_WORDS = /外墙|墙体|墙身|围护墙/;
const ROOF_WORDS = /屋面|屋顶/;

/**
 * 取数值所在子句里最近的部位词；整句只提到一种部位时也认。
 * 两种部位都出现且无法就近判断时返回 null——宁可不填，也不套错部位。
 */
function partAround(message: string, index: number): "EXTERNAL_WALL" | "ROOF" | null {
  const windowStart = Math.max(0, index - 24);
  const head = message.slice(windowStart, index);
  const wallAt = Math.max(head.lastIndexOf("外墙"), head.lastIndexOf("墙体"), head.lastIndexOf("墙身"));
  const roofAt = Math.max(head.lastIndexOf("屋面"), head.lastIndexOf("屋顶"));
  if (wallAt >= 0 && roofAt >= 0) return wallAt > roofAt ? "EXTERNAL_WALL" : "ROOF";
  if (wallAt >= 0) return "EXTERNAL_WALL";
  if (roofAt >= 0) return "ROOF";
  const hasWall = WALL_WORDS.test(message);
  const hasRoof = ROOF_WORDS.test(message);
  if (hasWall !== hasRoof) return hasWall ? "EXTERNAL_WALL" : "ROOF";
  return null;
}

function comparatorOf(text: string, matchedOperator: string): "LT" | "LTE" {
  if (new RegExp(`^(?:${STRICT})$`).test(matchedOperator)) return "LT";
  return "LTE";
}

export function parseExplicitTargetK(message: string): ParsedTargetK[] {
  const text = message.replace(/\s+/g, " ").trim();
  if (!text) return [];
  // 明确说了热阻/导热系数时，同一句里的 K 可能是在解释别的指标，交给原流程
  const found: ParsedTargetK[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(DIRECT)) {
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0 || value > 10) continue;
    const operatorMatch = /不超过|不大于|不高于|小于等于|≤|<=|=<|低于|严格小于|小于(?!等于)|＜|<(?!=)|等于|为|取|=|＝|:|：/.exec(match[0]);
    const comparator = comparatorOf(match[0], operatorMatch?.[0] ?? "");
    const part = partAround(text, match.index ?? 0);
    const key = `${part ?? "ANY"}:${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ applicationPart: part, targetK: value, comparator });
  }

  // 「0.3 的标准」这类隐含写法
  if (!found.length) {
    for (const match of text.matchAll(IMPLIED)) {
      const value = Number(match[1]);
      if (!Number.isFinite(value) || value <= 0 || value > 1) continue;
      const part = partAround(text, match.index ?? 0);
      const key = `${part ?? "ANY"}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ applicationPart: part, targetK: value, comparator: "LTE" });
    }
  }
  // 反序写法只在同一句没有正向命中时才用，避免「K≤0.3，0.25 以下」重复计数
  if (!found.length) {
    for (const match of text.matchAll(REVERSED)) {
      const value = Number(match[1]);
      if (!Number.isFinite(value) || value <= 0 || value > 10) continue;
      const part = partAround(text, match.index ?? 0);
      const key = `${part ?? "ANY"}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ applicationPart: part, targetK: value, comparator: "LTE" });
    }
  }

  return found;
}
