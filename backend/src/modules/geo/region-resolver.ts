/**
 * 地区解析器（纯函数，无 IO）。
 *
 * 输入用户原话或历史字段值，输出三态：唯一命中 / 多义待确认 / 无法核验。
 * 设计红线：
 * 1. **不做前缀或包含匹配**。用户说「朝阳」时，若按包含匹配会命中「朝阳市」，
 *    但对方很可能是北京朝阳区 → 这类错配会让整份选型报告的依据失效。
 * 2. 短名/别名命中的结果标记 needsConfirmation，由界面再确认一次。
 * 3. 无法核验时保留原文，不推断气候区、不套用邻市标准。
 */

export type RegionLifecycle = "ACTIVE" | "RENAMED" | "MERGED";

export type RegionLike = {
  code: string;
  name: string;
  shortName?: string | null;
  provinceName?: string | null;
  aliases?: readonly string[] | null;
  climateZoneCode?: string | null;
  nationalCode?: string | null;
  lifecycle?: RegionLifecycle | null;
  supersededByCode?: string | null;
};

export type RegionMatchKind = "CODE" | "NATIONAL_CODE" | "NAME" | "SHORT_NAME" | "ALIAS" | "REDIRECT";

export type RegionCandidate = {
  code: string;
  name: string;
  provinceName: string | null;
  climateZoneCode: string | null;
};

export type RegionResolution =
  | {
    status: "RESOLVED";
    code: string;
    name: string;
    provinceName: string | null;
    climateZoneCode: string | null;
    matchedBy: RegionMatchKind;
    /** 短名/别名命中的结果建议界面二次确认（如「朝阳」可能指辽宁，也可能是北京朝阳区） */
    needsConfirmation: boolean;
    /** 经重定向（地名变更/撤并）解析时，原始旧编码 */
    redirectedFrom?: string;
  }
  | { status: "AMBIGUOUS"; candidates: RegionCandidate[]; normalizedInput: string }
  | { status: "UNVERIFIED"; normalizedInput: string };

/** NFKC + 去空白 + 全角转半角，保证「杭州市」「杭州 市」等价 */
export function normalizeRegionText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, "").trim();
}

/** 去掉行政区划后缀，仅用于与 shortName / 别名比较 */
export function stripAdminSuffix(value: string): string {
  return normalizeRegionText(value)
    /**
     * 客户习惯说「武汉项目」「兰州工程」这类带项目后缀的地名，
     * 以前只剥行政后缀，于是「武汉项目」匹配不到「武汉」，系统还会追问城市。
     */
    .replace(/(项目|工程|工地|标段|小区|楼盘|园区|新盘)$/u, "")
    .replace(/(特别行政区|自治区|自治州|自治县|地区|林区|新区)$/u, "")
    .replace(/(省|市|盟|县|区)$/u, "");
}

/**
 * 拆解「浙江省 · 杭州市」这类拼接串。
 * 按常见分隔符切分后取最后一段（用户的书写习惯是「大→小」）。
 */
export function splitRegionText(value: string): string[] {
  return value.split(/[·•・/\\,，、|>→-]/u).map(part => part.trim()).filter(Boolean);
}

/** 业务编码：省份简称 + 官方全名，稳定且可读（见 plan/07 第 3.2 节方案 B） */
export function buildRegionCode(provinceName: string | null | undefined, name: string): string {
  const province = provinceName?.trim();
  return province ? `${province}-${name}` : name;
}

type IndexedRegion = {
  region: RegionLike;
  fullKey: string;
  shortKey: string | null;
  aliasKeys: string[];
};

function indexRegions(regions: readonly RegionLike[]): IndexedRegion[] {
  return regions.map(region => ({
    region,
    fullKey: normalizeRegionText(region.name),
    shortKey: region.shortName ? normalizeRegionText(region.shortName) : stripAdminSuffix(region.name) || null,
    aliasKeys: (region.aliases ?? []).map(alias => normalizeRegionText(alias)).filter(Boolean)
  }));
}

function toCandidate(region: RegionLike): RegionCandidate {
  return {
    code: region.code,
    name: region.name,
    provinceName: region.provinceName ?? null,
    climateZoneCode: region.climateZoneCode ?? null
  };
}

function resolveByCode(code: string, regions: readonly RegionLike[]): RegionLike | undefined {
  return regions.find(region => region.code === code);
}

/** 沿 supersededByCode / 重定向表找到最终 ACTIVE 行；最多 5 跳，避免脏数据死循环 */
function followRedirect(
  start: RegionLike,
  regions: readonly RegionLike[],
  redirects: ReadonlyMap<string, string>
): { region: RegionLike; redirectedFrom?: string } {
  let current = start;
  let redirectedFrom: string | undefined;
  const seen = new Set<string>([start.code]);
  for (let hop = 0; hop < 5; hop += 1) {
    const nextCode = current.supersededByCode ?? redirects.get(current.code);
    if (!nextCode) return { region: current, redirectedFrom };
    if (seen.has(nextCode)) return { region: current, redirectedFrom };
    seen.add(nextCode);
    redirectedFrom = redirectedFrom ?? current.code;
    const next = resolveByCode(nextCode, regions);
    if (!next) return { region: current, redirectedFrom };
    current = next;
  }
  return { region: current, redirectedFrom };
}

/**
 * 主解析入口。
 * @param input 用户原话或历史字段值
 * @param regions 已发布地区（调用方负责只传 PUBLISHED 行）
 * @param redirects 旧码 → 新码 的显式映射（地名变更时维护）
 */
export function resolveRegion(
  input: string | null | undefined,
  regions: readonly RegionLike[],
  redirects: ReadonlyArray<{ oldCode: string; newCode: string }> = []
): RegionResolution {
  const raw = (input ?? "").trim();
  const normalizedInput = normalizeRegionText(raw);
  if (!normalizedInput) return { status: "UNVERIFIED", normalizedInput: "" };

  const redirectMap = new Map(redirects.map(item => [item.oldCode, item.newCode]));

  // 1) 直接给的是编码
  const direct = resolveByCode(raw, regions) ?? resolveByCode(normalizedInput, regions);
  if (direct) {
    const { region, redirectedFrom } = followRedirect(direct, regions, redirectMap);
    return {
      status: "RESOLVED",
      code: region.code,
      name: region.name,
      provinceName: region.provinceName ?? null,
      climateZoneCode: region.climateZoneCode ?? null,
      matchedBy: "CODE",
      needsConfirmation: false,
      ...(redirectedFrom ? { redirectedFrom } : {})
    };
  }

  // 2) 国标码（有对照表时）
  const byNational = regions.find(region => region.nationalCode === normalizedInput);
  if (byNational) {
    const { region, redirectedFrom } = followRedirect(byNational, regions, redirectMap);
    return {
      status: "RESOLVED",
      code: region.code,
      name: region.name,
      provinceName: region.provinceName ?? null,
      climateZoneCode: region.climateZoneCode ?? null,
      matchedBy: "NATIONAL_CODE",
      needsConfirmation: false,
      ...(redirectedFrom ? { redirectedFrom } : {})
    };
  }

  // 3) 名称匹配：先整串，再按分隔符取末段（「浙江省 · 杭州市」）
  const index = indexRegions(regions);
  const tries: string[] = [normalizedInput];
  const parts = splitRegionText(raw);
  if (parts.length > 1) tries.push(normalizeRegionText(parts[parts.length - 1]!));

  for (const key of tries) {
    const shortKey = stripAdminSuffix(key);

    const exact = index.filter(item => item.fullKey === key);
    if (exact.length === 1) return resolved(exact[0]!.region, "NAME", false, regions, redirectMap);
    if (exact.length > 1) return { status: "AMBIGUOUS", candidates: exact.map(item => toCandidate(item.region)), normalizedInput };

    // 短名与别名命中需要二次确认：短名可能与其他地区的区县同名（如「朝阳」）
    const shortHits = index.filter(item => item.shortKey === key || (shortKey.length >= 2 && item.shortKey === shortKey));
    if (shortHits.length === 1) return resolved(shortHits[0]!.region, "SHORT_NAME", true, regions, redirectMap);
    if (shortHits.length > 1) return { status: "AMBIGUOUS", candidates: shortHits.map(item => toCandidate(item.region)), normalizedInput };

    const aliasHits = index.filter(item => item.aliasKeys.includes(key));
    if (aliasHits.length === 1) return resolved(aliasHits[0]!.region, "ALIAS", true, regions, redirectMap);
    if (aliasHits.length > 1) return { status: "AMBIGUOUS", candidates: aliasHits.map(item => toCandidate(item.region)), normalizedInput };
  }

  // 4) 只给编码、但编码已失效（旧码重定向）
  const redirected = redirectMap.get(normalizedInput);
  if (redirected) {
    const target = resolveByCode(redirected, regions);
    if (target) return resolved(target, "REDIRECT", false, regions, redirectMap, normalizedInput);
  }

  return { status: "UNVERIFIED", normalizedInput };
}

function resolved(
  region: RegionLike,
  matchedBy: RegionMatchKind,
  needsConfirmation: boolean,
  regions: readonly RegionLike[],
  redirectMap: ReadonlyMap<string, string>,
  redirectedFrom?: string
): RegionResolution {
  // 命中 RENAMED/MERGED 时继续沿后继编码解析，历史值仍能落到当前有效城市
  const followed = followRedirect(region, regions, redirectMap);
  const finalRegion = followed.region;
  const from = redirectedFrom ?? followed.redirectedFrom;
  return {
    status: "RESOLVED",
    code: finalRegion.code,
    name: finalRegion.name,
    provinceName: finalRegion.provinceName ?? null,
    climateZoneCode: finalRegion.climateZoneCode ?? null,
    matchedBy,
    needsConfirmation,
    ...(from ? { redirectedFrom: from } : {})
  };
}
