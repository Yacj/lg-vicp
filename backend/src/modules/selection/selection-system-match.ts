/**
 * 客户说的体系名 → 已发布体系。
 *
 * 三件事必须做对：
 * 1. 客户很少写「Ⅰ型」，更多说「一型 / 1型 / 三型」——统一归一化后再比；
 * 2. 客户可能一次要多个体系（「Ⅰ型和Ⅱ型都看看」），这时不能当成歧义；
 * 3. 只说了核心名（「预制混凝土保温外墙板」）时，把同族几套都找出来交给对话层追问，
 *    而不是直接回「没对上」。
 */

const NUMERAL: Array<[RegExp, string]> = [
  // 罗马数字按码位替换；字母 I 只在紧跟「型」时才当型号，避免把 VICP 变成 V1CP
  [/Ⅲ/g, "3"],
  [/Ⅱ/g, "2"],
  [/Ⅰ/g, "1"],
  [/III(?=型)/g, "3"],
  [/II(?=型)/g, "2"],
  [/I(?=型)/g, "1"],
  [/一型/g, "1型"],
  [/二型/g, "2型"],
  [/三型/g, "3型"],
  [/１/g, "1"],
  [/２/g, "2"],
  [/３/g, "3"],
];

/** 归一化：罗马数字/中文数字/全角数字 → 阿拉伯数字，去掉空白 */
export function normalizeSystemText(value: string) {
  let text = value.replace(/\s+/g, "").replace(/夹心/g, "夹芯");
  for (const [pattern, replacement] of NUMERAL) text = text.replace(pattern, replacement);
  // 全角转半角 + 统一小写：客户输入「cb型」「ＣＢ型」时，系统名里的「CB型」原本对不上
  return normalizeLoose(text);
}

/** 去掉通用后缀后的核心名，用于「只说了半截名字」的匹配 */
import { systemTraitsIn } from "../../shared/domain-text-normalize.js";
import { normalizeLoose } from "../../shared/text-normalize.js";
import { bestSubstringMatch, fuzzyMatches } from "../../shared/fuzzy-match.js";

function coreOf(name: string) {
  return normalizeSystemText(name).replace(/外墙外保温|外墙|屋面|屋顶|系统|体系/g, "");
}


/**
 * 最长公共子串：用于「客户说的词没进关键词表」时兜底。
 *
 * 为什么不用关键词表：系统名里带「超低能耗建筑」「复合外模板」这类定语，
 * 客户会顺手说出来，但每加一个新词就要改一次代码，迟早漏。
 * 这里直接拿客户原话和系统名比公共片段，谁最长谁是同一族。
 */
function longestCommonSubstring(left: string, right: string) {
  if (!left || !right) return ""
  let best = ""
  const previous = new Array(right.length + 1).fill(0)
  for (let i = 1; i <= left.length; i++) {
    let diagonal = 0
    for (let j = 1; j <= right.length; j++) {
      const saved = previous[j]
      if (left[i - 1] === right[j - 1]) {
        previous[j] = diagonal + 1
        if (previous[j] > best.length) best = left.slice(i - previous[j], i)
      }
      else previous[j] = 0
      diagonal = saved
    }
  }
  return best
}

export function matchPublishedSystems(
  message: string,
  systems: Array<{ id: string; name: string }>,
  part?: "EXTERNAL_WALL" | "ROOF"
) {
  // 末尾语气词会挡住名称包含判断（「超低能耗的」里多了个「的」），先去掉
  const text = normalizeSystemText(message).replace(/[的了吧呢啊嘛]+$/g, "");
  const tailOf = (name: string) => normalizeSystemText(name).replace(/^(超低能耗用)?([a-z0-9]{1,2}|[123]|一|二|三)型/, "");
  const prefixOf = (name: string) => {
    const match = /^(超低能耗用)?([a-z0-9]{1,2}|[123]|一|二|三)型/.exec(normalizeSystemText(name));
    return match ? `${match[1] ?? ""}${match[2]}型` : "";
  };
  const mentionedTypes = new Set([...text.matchAll(/(超低能耗用)?([a-z]{1,2}|[123])型/g)].map(m => `${m[1] ?? ""}${m[2]}型`));
  const byNumeral = (item: { name: string }) => {
    if (!mentionedTypes.size) return true;
    const prefix = prefixOf(item.name);
    if (!prefix) return false;
    // 客户可能只说了型号的前半截（「c型」指「CB型」），按前缀互相匹配
    return [...mentionedTypes].some(typed => prefix.startsWith(typed) || typed.startsWith(prefix));
  };

  // 1) 完整名字命中
  let pool = systems.filter(item => item.name && text.includes(normalizeSystemText(item.name)));

  /**
   * 1.5) 反向包含：客户只说类别简称（「金属面」→ VICP金属面夹芯板系统、「装饰板」→ 复合保温装饰板）。
   * 这类简称只有 2–4 个字，够不到下面「最长公共子串 ≥ 4」的兜底，于是明明有这一类却被答成「没找到」。
   * 排除掉「系统」「保温」这种纯通用词，避免一句话把所有系统都收进来。
   */
  if (!pool.length) {
    const generic = /^(系统|保温|外墙|屋面|板|的|了|吧|呢|啊)+$/;
    const bare = text.replace(/[的了吧呢啊嘛]+$/g, "");
    if (bare.length >= 2 && !generic.test(bare)) {
      pool = systems.filter(item => normalizeSystemText(item.name ?? "").includes(bare));
    }
  }

  // 2) 同族命中：句子里出现「去掉型号后的名称主体」，就把同族所有型号收进来。
  //    不用「前几个字」兜底——「VICP复合」同时属于复合保温板和复合外模板，会认错家族。
  // 与完整命中「合并」：说了两套时，完整命中的那套不能让同族其他型号被漏掉
  pool = [...new Set([...pool, ...systems.filter(item => {
    const tail = tailOf(item.name);
    return tail.length >= 8 && text.includes(tail) && byNumeral(item);
  })])];

  // 2.5) 客户只给特征词（「薄抹灰那套」「夹心板那种」）时，按特征把同族全部收进来，
  //      上层会列出具体型号让客户挑，而不是反问「你要什么系统」。
  // 只在精确匹配完全落空时才用特征词兜底；否则「Ⅲ型VICP薄抹灰外保温系统」
  // 这种说全了名字的会被同族 5 套一起收进来，反而变成歧义反问。
  // 4) 通用兜底：客户提到系统名里的某个长定语（「超低能耗建筑」「复合外模板」）
  //    但没进关键词表时，按最长公共子串归到同一族，不再靠逐个补词。
  if (!pool.length) {
    const text = normalizeSystemText(message);
    const GENERIC_COMMON_SUBSTRING = /^(外墙|屋面|外)?(保温|墙体)?(系统|体系|外保温)$/;
    const scored = systems.map(item => {
      const name = normalizeSystemText(item.name ?? "");
      const common = longestCommonSubstring(text, name);
      if (GENERIC_COMMON_SUBSTRING.test(common)) return { item, length: 0, ratio: 0 };
      if (/现浇混凝土/.test(text) && /^混凝土(?:保温)?$/.test(common)) return { item, length: 0, ratio: 0 };
      return { item, length: common.length, ratio: name ? common.length / name.length : 0 };
    }).filter(entry => entry.length >= 4);
    const maxLength = scored.reduce((max, entry) => Math.max(max, entry.length), 0);
    if (maxLength >= 4) {
      const family = scored.filter(entry => entry.length >= maxLength - 1).map(entry => entry.item);
      /**
       * 客户同时点了型号（「复合外模板，我想要 G 型」）时，兜底收进来的整族必须再按型号收窄，
       * 否则 8 套一起进清单，客户明明指名了型号还要再挑一次。
       */
      const narrowed = mentionedTypes.size ? family.filter(byNumeral) : [];
      pool = narrowed.length ? narrowed : family;
    }
  }

  const traits = systemTraitsIn(message).filter(trait => !(trait === "预制混凝土" && /现浇混凝土/.test(message)));
  // 只说型号（「一型」「三型」）也要认：先收该型号全部，再用特征词收窄
  if (!pool.length && mentionedTypes.size) {
    const sameType = systems.filter(item => mentionedTypes.has(prefixOf(item.name)));
    const narrowed = traits.length ? sameType.filter(item => traits.every(trait => normalizeSystemText(item.name).includes(trait))) : [];
    pool = narrowed.length ? narrowed : sameType;
  }
  else if (!pool.length && traits.length) {
    pool = systems.filter(item => item.name && traits.every(trait => normalizeSystemText(item.name).includes(trait)));
  }

  // 3) 名称主体本身也允许写短（「VICP薄抹灰」），但要求命中前 8 个字，避免半截误配
  if (!pool.length) {
    pool = systems.filter(item => {
      const tail = tailOf(item.name);
      return tail.length >= 8 && text.includes(tail.slice(0, 7)) && byNumeral(item);
    });
  }

  // 4) 最后才用去掉通用词的核心名（「预制混凝土保温外墙板」这种整段口语）
  if (!pool.length) {
    pool = systems
      .map(item => ({ item, core: coreOf(item.name) }))
      .filter(entry => entry.core.length >= 6 && text.includes(entry.core))
      .map(entry => entry.item);
  }

  // 只说型号（「一型」「三型」）也要认：先收该型号全部，再用特征词收窄
  if (!pool.length && mentionedTypes.size) {
    const sameType = systems.filter(item => mentionedTypes.has(prefixOf(item.name)));
    const narrowed = traits.length ? sameType.filter(item => traits.every(trait => normalizeSystemText(item.name).includes(trait))) : [];
    pool = narrowed.length ? narrowed : sameType;
  }
  else if (!pool.length && traits.length) {
    pool = systems.filter(item => item.name && traits.every(trait => normalizeSystemText(item.name).includes(trait)));
  }

  // 3) 名称主体本身也允许写短（「VICP薄抹灰」），但要求命中前 8 个字，避免半截误配
  if (!pool.length) {
    pool = systems.filter(item => {
      const tail = tailOf(item.name);
      return tail.length >= 8 && text.includes(tail.slice(0, 7)) && byNumeral(item);
    });
  }

  // 4) 最后才用去掉通用词的核心名（「预制混凝土保温外墙板」这种整段口语）
  if (!pool.length) {
    pool = systems
      .map(item => ({ item, core: coreOf(item.name) }))
      .filter(entry => entry.core.length >= 6 && text.includes(entry.core))
      .map(entry => entry.item);
  }

  /**
   * 类别 + 型号同时给出时（「薄抹灰，Ⅲ型的那个」「薄抹灰 Ⅱ型」），
   * 这一类里往往还有「超低能耗建筑用…」「复合保温板外贴…」等同型号变体，
   * 一起列出来客户还得再选一次。这里按「型号之后紧跟品牌+类别」收窄：
   * Ⅲ型VICP薄抹灰外保温系统 ✅ / Ⅲ型超低能耗建筑用VICP薄抹灰… ✗ / Ⅲ型VICP复合保温板外贴…薄抹灰 ✗
   */
  if (pool.length > 1 && mentionedTypes.size) {
    const categories = ["薄抹灰", "复合外模板", "复合保温装饰板", "复合加气混凝土板墙体", "金属面夹芯板", "金属面", "预制混凝土夹心外墙板", "预制混凝土保温外墙板", "复合保温板外墙"];
    const mentionedCategories = categories.filter(category => text.includes(category));
    if (mentionedCategories.length) {
      const strict = pool.filter(item => mentionedCategories
        .some(category => tailOf(item.name).startsWith(`vicp${category}`)));
      if (strict.length) pool = strict;
    }
  }
  if (pool.length < 2 || !part) return pool;
  const word = part === "EXTERNAL_WALL" ? /外墙/ : /屋面|屋顶/;
  const narrowed = pool.filter(item => word.test(item.name));
  return narrowed.length ? narrowed : pool;
}

/** 客户这句话是不是在表达「多选」：出现并列词，或明说都要 */
export function wantsMultipleSystems(message: string) {
  /**
   * 「1型和2型有什么区别」是在问差异，不是要把两套一起查。
   * 这类问法交给模型逐条解释，按多选处理会把对比变成一份选型清单。
   */
  if (isSystemDifferenceQuestion(message)) return false;
  // 「所有的」「全部」是客户最常见的说法，之前只认「都/全」，这两个都漏了
  return /都|全|所有|全部|两个|三个|几套|多套|以及|和|与|、|对比|比较|一起|每个/.test(message);
}

/** 客户在问几个型号之间的差别，而不是在选型或多选 */
export function isSystemDifferenceQuestion(message: string) {
  const asksDifference = /区别|差别|不同|差异|差在哪|哪个好|有何不同/.test(message);
  const mentionsTypes = /(?:[ⅠⅡⅢⅣⅤ]|\d|[A-Za-z]{1,2})\s*型/.test(message) || /\d\s*和\s*\d/.test(message);
  return asksDifference && mentionsTypes;
}

/**
 * 没有精确命中时给「最接近的」建议。
 * 按字符重合度排序，只返回前 3 个，避免把一堆不相干的体系推给客户。
 */
export function suggestClosestSystems(message: string, systems: Array<{ id: string; name: string }>) {
  const text = normalizeSystemText(message);
  // 错字（薄膜灰→薄抹灰）靠编辑距离认，字符重合认不出来
  const direct = fuzzyMatches(text, systems, item => coreOf(item.name));
  if (direct.length) return direct.slice(0, 3);
  const inMessage = bestSubstringMatch(text, systems, item => normalizeSystemText(item.name));
  return inMessage.slice(0, 3);
}
