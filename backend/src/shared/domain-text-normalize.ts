import { bestSubstringMatch } from "./fuzzy-match.js";

/**
 * 客户口语归一化：把同义说法、常见错字、拼音混写统一成标准词。
 *
 * 为什么需要它：下游全是 `/外墙|墙体/` 这类硬正则，
 * 客户写「屋檐」「外墙面」「屋mian」都会漏掉，然后系统一直说「还缺条件」。
 * 这里不做语义猜测，只做「同一个词的另一种写法」，不改变任何业务判断。
 */
const PINYIN_FIX: Array<[RegExp, string]> = [
  [/mian/gi, '面'],
  [/wai\s*qiang/gi, '外墙'],
  [/nei\s*qiang/gi, '内墙'],
  [/wu\s*mian/gi, '屋面'],
]

/** 部位同义词：左侧一律替换成标准词 */
const PART_SYNONYMS: Array<[RegExp, string]> = [
  [/外墙(?:面|体|墙)?|围护墙|山墙|外强|外墙面层/g, '外墙'],
  [/屋[面顶檐]|楼顶|顶面|屋顶/g, '屋面'],
]

/** 口径同义词 */
const MODE_SYNONYMS: Array<[RegExp, string]> = [
  [/当量(?:法|计算)?|等效(?:法|计算)?/g, '当量'],
  [/分层(?:法|计算)?|逐层(?:法|计算)?/g, '分层'],
]

/** 建筑类型口语 */
const BUILDING_SYNONYMS: Array<[RegExp, string]> = [
  [/住宅|民居|自住房|家装/g, '住宅'],
  [/公建|商业建筑|办公楼|写字楼|学校|医院/g, '公共建筑'],
]

export function normalizeDomainText(input: string) {
  let text = String(input ?? '')
  for (const [pattern, replacement] of PINYIN_FIX) text = text.replace(pattern, replacement)
  for (const [pattern, replacement] of PART_SYNONYMS) text = text.replace(pattern, replacement)
  for (const [pattern, replacement] of MODE_SYNONYMS) text = text.replace(pattern, replacement)
  for (const [pattern, replacement] of BUILDING_SYNONYMS) text = text.replace(pattern, replacement)
  return text
}

/**
 * 体系特征词：客户常只说「薄抹灰那套」「夹心板那种」，
 * 说不全型号。这里把特征词认出来，交给上层列出同族让客户挑。
 */
const SYSTEM_TRAITS: Array<[RegExp, string]> = [
  [/薄抹灰|抹灰/g, '薄抹灰'],
  [/夹心|三明治/g, '夹心'],
  [/外模板|模板/g, '外模板'],
  [/复合板|复合保温板/g, '复合板'],
  [/保温装饰|一体板/g, '一体板'],
  [/预制混凝土|预制墙板|PC板/g, '预制混凝土'],
  // 「超低能耗建筑用」是一整个体系族（Ⅰ/Ⅱ/Ⅲ 型各有一套），必须能单独认出来
  [/超低能耗|近零能耗|零能耗/g, '超低能耗'],
]

export function systemTraitsIn(input: string) {
  const text = normalizeDomainText(input)
  const direct = SYSTEM_TRAITS.filter(([pattern]) => pattern.test(text)).map(([, trait]) => trait)
  if (direct.length) return direct
  // 错字兜底：「薄膜灰」和「薄抹灰」只差一个字，按编辑距离认
  const traits = SYSTEM_TRAITS.map(([, trait]) => trait)
  return bestSubstringMatch(text, traits, trait => trait, 0.6)
}
