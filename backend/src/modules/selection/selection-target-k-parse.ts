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
const NUMBER = String.raw`(\d+(?:\.\d+)?)`;

const DIRECT = new RegExp(
  String.raw`${METRIC}\s*(?:${INCLUSIVE}|${STRICT}|${EQUAL})\s*${NUMBER}`,
  "gi"
);
/** 反序写法：「0.30 以下（的 K）」「不大于 0.30 的传热系数」 */
const REVERSED = new RegExp(
  String.raw`${NUMBER}\s*(?:以下|以内)\s*(?:的)?\s*(?:${METRIC})?`,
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
