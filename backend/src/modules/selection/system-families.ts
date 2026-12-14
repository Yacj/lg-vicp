/**
 * 「总系统」（保温系统族）与成员体系的对应关系。
 *
 * 客户不懂「I 型 / II 型」这种型号差别，也不该被要求选型号：
 * 对话里只让他点一个总系统（薄抹灰 / 装饰板 / 复合外模板…），
 * 具体体系由这里按默认型号规则挑一套——I 型优先，没有 I 型取唯一那套，
 * 只剩 II/III 的取 II 型；III 型只在客户明确点名时才用。
 *
 * 族名与成员规则必须和最新系统表（热工计算汇总表 B/C 列）对齐：
 * B 列是族，C 列是「型号 + 做法」，两者在库里被拼成了一个系统名，
 * 这里用名称规则把它们重新拆开。新增体系如果没被任何族命中，
 * `unassignedSystems()` 会把它报出来，避免悄悄漏掉。
 */

export type SystemFamilyKey =
  | "composite-eps-thin-plaster"
  | "thin-plaster"
  | "ultra-thin-plaster"
  | "decor-board"
  | "formwork"
  | "formwork-aa"
  | "formwork-ab"
  | "aac-wall"
  | "precast-sandwich"
  | "precast-insulation"
  | "composite-panel-wall"
  | "metal-sandwich"
  | "roof";

export interface SystemFamilyDefinition {
  key: SystemFamilyKey;
  /** 选项卡上的名称（与图集口径一致） */
  label: string;
  /** 客户嘴里可能说的词，命中即认定选了这个族 */
  keywords: readonly string[];
  part: "EXTERNAL_WALL" | "ROOF";
  /** 卡片上那句小字：客户靠它判断该点哪个 */
  hint: string;
  match: (name: string) => boolean;
}

const isUltraThinPlaster = (name: string) => name.includes("超低能耗") && name.includes("薄抹灰");
const isCompositeEpsThinPlaster = (name: string) =>
  name.includes("复合保温板外贴") || (name.includes("外贴") && name.includes("热固") && name.includes("薄抹灰"));

export const SYSTEM_FAMILIES: readonly SystemFamilyDefinition[] = [
  {
    key: "composite-eps-thin-plaster",
    label: "VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统",
    keywords: ["外贴热固复合聚苯板", "复合保温板外贴", "外贴热固", "外贴聚苯板", "热固复合聚苯板薄抹灰"],
    part: "EXTERNAL_WALL",
    hint: "15mm VICP复合保温板外贴热固复合聚苯板",
    match: isCompositeEpsThinPlaster
  },
  {
    key: "thin-plaster",
    label: "VICP薄抹灰外保温系统",
    keywords: ["薄抹灰", "抹灰"],
    part: "EXTERNAL_WALL",
    hint: "最常用，涂料饰面",
    match: name => name.includes("薄抹灰") && !isUltraThinPlaster(name) && !isCompositeEpsThinPlaster(name)
  },
  {
    key: "ultra-thin-plaster",
    label: "超低能耗建筑用VICP薄抹灰外保温系统",
    keywords: ["超低能耗薄抹灰", "超低能耗抹灰", "超低能耗建筑用"],
    part: "EXTERNAL_WALL",
    hint: "超低能耗建筑用",
    match: isUltraThinPlaster
  },
  {
    key: "decor-board",
    label: "VICP复合保温装饰板保温系统",
    keywords: ["装饰板", "保温装饰板"],
    part: "EXTERNAL_WALL",
    hint: "带装饰面层，免二次涂装",
    match: name => name.includes("装饰板")
  },
  {
    /**
     * AA 板 = 外模板体系里的 Y 型、G 型（客户公司内部叫法）。
     * 它们没有 I/II/III 型号，按型号取系统的逻辑会把它们漏掉，单独成族才能被选中。
     */
    key: "formwork-aa",
    label: "VICP复合外模板（Y型/G型 · AA板）",
    keywords: ["y型", "g型", "aa板", "抗折"],
    part: "EXTERNAL_WALL",
    hint: "保温层更厚，抗折性能更好",
    // 「要 AA 板」「Y型那套」都得认，不能只认系统全名
    match: name => /aa\s*板/i.test(name) || (name.includes("外模板") && /[yg]型/i.test(name))
  },
  {
    /** AB 板 = CB 型外模板 */
    key: "formwork-ab",
    label: "VICP复合外模板（CB型 · AB板）",
    keywords: ["cb型", "ab板"],
    part: "EXTERNAL_WALL",
    hint: "芯材更厚，承载力更高",
    match: name => /ab\s*板/i.test(name) || /cb型/i.test(name)
  },
  {
    key: "formwork",
    label: "VICP复合外模板保温系统",
    keywords: ["复合外模板", "外模板", "免拆模板", "现浇混凝土", "结构一体化", "保温结构一体化", "大模内置"],
    part: "EXTERNAL_WALL",
    hint: "浇筑时当模板，免拆",
    match: name => name.includes("外模板")
  },
  {
    key: "aac-wall",
    label: "VICP复合加气混凝土板墙体系统",
    keywords: ["加气混凝土", "加气块", "加气板"],
    part: "EXTERNAL_WALL",
    hint: "基层是加气混凝土板",
    match: name => name.includes("加气混凝土")
  },
  {
    key: "precast-sandwich",
    label: "VICP预制混凝土夹心外墙板",
    keywords: ["夹心外墙板", "预制夹心"],
    part: "EXTERNAL_WALL",
    hint: "工厂预制，保温层夹在中间",
    match: name => name.includes("夹心外墙板")
  },
  {
    key: "precast-insulation",
    label: "VICP预制混凝土保温外墙板",
    keywords: ["保温外墙板", "预制保温外墙板"],
    part: "EXTERNAL_WALL",
    hint: "工厂预制，外挂保温",
    match: name => name.includes("保温外墙板") && !name.includes("夹心")
  },
  {
    key: "composite-panel-wall",
    label: "VICP复合保温板外墙",
    keywords: ["复合保温板外墙"],
    part: "EXTERNAL_WALL",
    hint: "复合板直接上墙",
    // 「复合保温板外贴…薄抹灰」是薄抹灰族的成员，别重复归到这里
    match: name => name.includes("复合保温板外墙") && !name.includes("外贴")
  },
  {
    key: "metal-sandwich",
    label: "VICP金属面夹芯板系统",
    keywords: ["金属面夹芯", "金属夹芯"],
    part: "EXTERNAL_WALL",
    hint: "金属板夹芯，厂房幕墙用",
    match: name => name.includes("金属面夹")
  },
  {
    key: "roof",
    label: "VICP屋面保温系统",
    keywords: ["屋面保温", "屋面"],
    part: "ROOF",
    hint: "屋面用，外墙项目不用选",
    match: name => name.includes("屋面")
  }
];

/** 型号：库里 I 型写成拉丁 I、Ⅱ/Ⅲ 型写成全角罗马数字，两种都认 */
const SPEC_CLASS_PATTERNS: Array<{ rank: number; test: RegExp }> = [
  { rank: 1, test: /^(?:I|Ⅰ)型/ },
  { rank: 2, test: /^(?:II|Ⅱ)型/ },
  { rank: 3, test: /^(?:III|Ⅲ)型/ },
  { rank: 5, test: /^(?:IV|Ⅳ)型/ },
  { rank: 4, test: /^(?:Y型|G型|CB型)/ },
  { rank: 6, test: /^超低能耗用/ }
];

export const SPEC_CLASS_LABEL: Record<number, string> = {
  1: "I型",
  2: "II型",
  3: "III型",
  4: "特殊型号（Y/G/CB）",
  5: "IV型",
  6: "超低能耗用型号",
  9: "未标型号"
};

function specRank(name: string): number {
  for (const item of SPEC_CLASS_PATTERNS) {
    if (item.test.test(name)) return item.rank;
  }
  return 9;
}

export function familyOfSystemName(name: string): SystemFamilyDefinition | null {
  const text = String(name ?? "").trim();
  if (!text) return null;
  return SYSTEM_FAMILIES.find(family => family.match(text)) ?? null;
}

/** 库里没被任何族认领的系统，用来在测试/启动时报警，避免新增体系悄悄漏掉 */
export function unassignedSystems(names: readonly string[]): string[] {
  return names.filter(name => !familyOfSystemName(name));
}

/**
 * 客户文字（或卡片点选的 label）里是否点了某个总系统。
 * 先按完整 label 精确匹配，再按关键词——否则「超低能耗建筑用VICP薄抹灰…」
 * 会被「薄抹灰」抢成普通薄抹灰族。
 */
export function matchFamilyByText(text: string): SystemFamilyDefinition | null {
  const source = String(text ?? "").trim();
  if (!source) return null;
  const exact = SYSTEM_FAMILIES.find(family => source === family.label);
  if (exact) return exact;
  const containsLabel = SYSTEM_FAMILIES
    .filter(family => source.includes(family.label))
    .sort((left, right) => right.label.length - left.label.length)[0];
  if (containsLabel) return containsLabel;
  // 长关键词优先：「超低能耗薄抹灰」不能被「薄抹灰」先抢走
  const ordered = [...SYSTEM_FAMILIES].sort((left, right) => {
    const leftMax = Math.max(...left.keywords.map(item => item.length));
    const rightMax = Math.max(...right.keywords.map(item => item.length));
    return rightMax - leftMax;
  });
  /**
   * 关键词比较前先归一化：去掉空格、统一小写。
   * 客户打「要 AA 板」时，AA 和 板 之间往往有空格，直接 includes("aa板") 匹配不上，
   * 于是这句话被当成不认识的系统名，回「这个名字我还没对上现有体系」。
   */
  const normalize = (value: string) => String(value ?? "").toLowerCase().replace(/\s+/g, "");
  const normalizedSource = normalize(source);
  for (const family of ordered) {
    if (family.keywords.some(keyword => normalizedSource.includes(normalize(keyword)))) return family;
  }
  return null;
}

/** 客户是否明确指定了型号（I 型 / 三型 / Y 型 / CB 型…） */
export function explicitSpecClassIn(message: string): string | null {
  const text = String(message ?? "");
  if (!text) return null;
  const map: Array<[RegExp, string]> = [
    [/(?:III|Ⅲ)\s*型|三\s*型/, "III型"],
    [/(?:II|Ⅱ)\s*型|二\s*型/, "II型"],
    [/(?:I|Ⅰ)\s*型|一\s*型/, "I型"],
    [/\bCB\s*型/i, "CB型"],
    [/超低能耗用\s*Y\s*型/i, "超低能耗用Y型"],
    [/超低能耗用\s*G\s*型/i, "超低能耗用G型"],
    [/超低能耗用\s*(?:Y|G)\s*型/i, "超低能耗用型号"],
    [/\bY\s*型/i, "Y型"],
    [/\bG\s*型/i, "G型"]
  ];
  for (const [pattern, label] of map) {
    if (pattern.test(text)) return label;
  }
  return null;
}

export interface FamilyMember<T extends { id: string; name: string }> {
  family: SystemFamilyDefinition;
  systems: T[];
}

/** 按族归并已发布体系，只返回确有成员的族（空族不进选项卡） */
export function groupSystemsByFamily<T extends { id: string; name: string }>(systems: readonly T[]): FamilyMember<T>[] {
  const buckets = new Map<SystemFamilyKey, T[]>();
  for (const system of systems) {
    const family = familyOfSystemName(system.name);
    if (!family) continue;
    buckets.set(family.key, [...(buckets.get(family.key) ?? []), system]);
  }
  return SYSTEM_FAMILIES
    .filter(family => (buckets.get(family.key)?.length ?? 0) > 0)
    .map(family => ({ family, systems: buckets.get(family.key)! }));
}

/**
 * 族内默认体系：I 型 → 唯一那套 → II 型。
 *
 * III 型、Y/G/CB、超低能耗用型号都不参与默认：这些要么是特定构造，
 * 要么是更贵的方案，客户没点名就不该给他。同一族里既有「纯薄抹灰 I 型」
 * 又有「复合保温板外贴…I 型」时，取纯薄抹灰（名字更短、最常用）。
 */
export function pickDefaultSystemInFamily<T extends { id: string; name: string }>(
  familyKey: SystemFamilyKey,
  systems: readonly T[]
): T | null {
  const family = SYSTEM_FAMILIES.find(item => item.key === familyKey);
  if (!family) return null;
  const members = systems.filter(system => family.match(system.name));
  if (!members.length) return null;
  const byRank = (rank: number) => members
    .filter(system => specRank(system.name) === rank)
    // 名字短的更「通用」：I型VICP薄抹灰…优先于 I型VICP复合保温板外贴…
    .sort((left, right) => left.name.length - right.name.length);
  return byRank(1)[0] ?? (members.length === 1 ? members[0] : undefined) ?? byRank(2)[0] ?? null;
}

/**
 * 族内「优先推荐」的一套或两套：I 型 + II 型。
 *
 * 客户给的口径是：默认推荐 I 型和 II 型，III 型以及 Y/G/CB、超低能耗用型号都不算优先。
 * 所以客户只报了总系统时，族内 I 型和 II 型各取最通用的那套一起算；
 * 客户点名型号时仍按点名走（走 resolveFamilyChoice）。
 */
export function pickRecommendedSystemsInFamily<T extends { id: string; name: string }>(
  familyKey: SystemFamilyKey,
  systems: readonly T[]
): T[] {
  const family = SYSTEM_FAMILIES.find(item => item.key === familyKey);
  if (!family) return [];
  const members = systems.filter(system => family.match(system.name));
  if (!members.length) return [];
  const pickByRank = (rank: number) => members
    .filter(system => specRank(system.name) === rank)
    // 名字短的更通用：纯薄抹灰优先于「复合保温板外贴…薄抹灰」
    .sort((left, right) => left.name.length - right.name.length)[0];
  const first = pickByRank(1) ?? (members.length === 1 ? members[0] : undefined) ?? pickByRank(2);
  const second = pickByRank(2);
  /**
   * Y 型 / G 型 / CB 型没有 I/II/III 型号，pickByRank 全部落空。
   * 这类族要按「成员」取，超低能耗版本往后排，最多给两个。
   */
  if (!first && !second) {
    const plain = members.filter(member => !member.name.includes("超低能耗"));
    return (plain.length ? plain : members).slice(0, 2);
  }
  const result: T[] = [];
  if (first) result.push(first);
  if (second && second !== first) result.push(second);
  return result;
}

/**
 * 族 + 明确型号 → 具体体系。
 * 客户说「复合外模板三型」这种，要给他 III 型那套，而不是默认 I 型。
 */
export function pickSystemInFamilyBySpec<T extends { id: string; name: string }>(
  familyKey: SystemFamilyKey,
  specClass: string,
  systems: readonly T[]
): T | null {
  const family = SYSTEM_FAMILIES.find(item => item.key === familyKey);
  if (!family) return null;
  const members = systems.filter(system => family.match(system.name));
  if (!members.length) return null;
  const wanted = specClass.replace(/\s/g, "");
  const hits = members.filter(system => {
    const name = system.name;
    if (wanted === "I型") return /^(?:I|Ⅰ)型/.test(name);
    if (wanted === "II型") return /^(?:II|Ⅱ)型/.test(name);
    if (wanted === "III型") return /^(?:III|Ⅲ)型/.test(name);
    if (wanted === "Y型") return /Y型/.test(name) && !/超低能耗用/.test(name);
    if (wanted === "G型") return /G型/.test(name) && !/超低能耗用/.test(name);
    if (wanted === "CB型") return /CB型/i.test(name);
    if (wanted === "超低能耗用Y型") return /超低能耗用.*Y型/i.test(name);
    if (wanted === "超低能耗用G型") return /超低能耗用.*G型/i.test(name);
    if (wanted === "超低能耗用型号") return /超低能耗用/.test(name);
    return false;
  });
  return hits.sort((left, right) => left.name.length - right.name.length)[0] ?? null;
}

export interface FamilyResolution<T extends { id: string; name: string }> {
  /** 最终落库的那一套；null 表示族内没有可用体系 */
  chosen: T | null;
  /** 同族候选，便于回话里解释“我给的是 I 型，III 型要的话也能换” */
  candidates: T[];
  /** 客户是否明确点了型号 */
  explicitSpecClass: string | null;
}

/**
 * 族选中后的收敛：客户点了型号就按型号取，没点就按默认规则。
 * 任何情况下都只返回**一套**——以前这里返回同族全部型号，客户就被追着问
 * 「您说的是这几套里的哪些」。
 */
export function resolveFamilyChoice<T extends { id: string; name: string }>(
  family: SystemFamilyDefinition,
  systems: readonly T[],
  specClass: string | null
): FamilyResolution<T> {
  const candidates = systems.filter(system => family.match(system.name));
  const explicit = specClass ?? null;
  const bySpec = explicit ? pickSystemInFamilyBySpec(family.key, explicit, systems) : null;
  const chosen = bySpec ?? (explicit ? null : pickDefaultSystemInFamily(family.key, systems));
  return { chosen, candidates, explicitSpecClass: specClass };
}

/** 选项卡数据：App 直接渲染，label 也是点击后发回对话的那句话 */
export interface SystemFamilyOption {
  key: SystemFamilyKey;
  label: string;
  part: "EXTERNAL_WALL" | "ROOF";
  hint: string;
}

/**
 * 静态清单：顺序与系统表 B 列一致，屋面放最后。
 * 不查库——卡片是“让客户挑一个总系统”，库里成员的增删不影响这十个族。
 */
export function systemFamilyOptions(): SystemFamilyOption[] {
  return SYSTEM_FAMILIES.map(family => ({
    key: family.key,
    label: family.label,
    part: family.part,
    hint: family.hint
  }));
}

/** 标准术语 2.0.17–2.0.19：现浇混凝土/结构一体化保温在图集中简称 VICP复合外模板保温系统 */
export function formworkAliasNote(message: string): string | null {
  if (/现浇混凝土|保温结构一体化|结构一体化|大模内置/.test(message) && !/外模板/.test(message)) {
    return "您说的现浇混凝土/结构一体化保温系统在图集中简称「VICP复合外模板保温系统」，已按该体系为您记录。";
  }
  return null;
}
