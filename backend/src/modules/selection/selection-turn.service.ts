import { and, desc, eq } from "drizzle-orm";
import { aiMessages, insulationSystems, regions } from "../../db/schema.js";
import { confirmsHeatTransferCoefficient } from "../ai/domain-clarification.js";
import { isThermalComplianceIntent } from "../../shared/ai-answer-contract.js";
import { isSystemDifferenceQuestion, matchPublishedSystems, suggestClosestSystems, wantsMultipleSystems } from "./selection-system-match.js";
import { rememberSystemNames } from "./selection-task-progress.js";
import { parseExplicitTargetK } from "./selection-target-k-parse.js";
import { parseExplicitCalculationMode } from "./selection-calc-mode-parse.js";
import { resolveBuildingType } from "../../shared/building-type.js";
import { normalizeDomainText } from "../../shared/domain-text-normalize.js";
import { resolveRegion, type RegionLike } from "../geo/region-resolver.js";
import { applySelectionTaskPatch, getSelectionTask, loadActiveTask, selectionTaskDto, startSelectionTask, type SelectionTaskContext } from "./selection-task.service.js";
import type { SelectionPartPatch, SelectionTaskPatch } from "./selection-part-merge.js";
import {
  selectionDeltaIsGrounded,
  selectionDeltaSchema,
  selectionPatchFromDelta,
  type SelectionDelta
} from "./selection-delta.js";

export async function applySelectionDeltaTurn(ctx: SelectionTaskContext, message: string, raw: unknown) {
  const parsed = selectionDeltaSchema.safeParse(raw);
  const delta = parsed.success && selectionDeltaIsGrounded(message, parsed.data) ? parsed.data : null;
  /**
   * 确定性兜底：客户说「外墙 K 不超过 0.30」时，模型是否抽出 targetK 不稳定，
   * 而旧的澄清规则又把 K 当成未知数字去反问，流程会卡死在第三步。
   * 指标名 + 比较词 + 数值齐备时直接采信原话；模型已给出同部位 K 时以模型为准。
   */
  const explicitK = parseExplicitTargetK(message);
  const explicitMode = parseExplicitCalculationMode(message);
  if (!delta && !explicitK.length && !explicitMode) {
    const current = await getSelectionTask(ctx);
    if (!current) return null;
    return {
      dto: current,
      followUp: current.progress.nextAsk?.text ?? "",
      blockedFormal: !current.progress.canEnterStep4,
      applied: false
    };
  }
  const published = await ctx.app.db.select({
    code: regions.code,
    name: regions.name,
    shortName: regions.shortName,
    provinceName: regions.provinceName,
    aliases: regions.aliases,
    climateZoneCode: regions.climateZoneCode,
    nationalCode: regions.nationalCode,
    lifecycle: regions.lifecycle,
    supersededByCode: regions.supersededByCode
  }).from(regions).where(eq(regions.status, "PUBLISHED"));
  const systems = await ctx.app.db.select({
    id: insulationSystems.id,
    name: insulationSystems.name,
    code: insulationSystems.code
  }).from(insulationSystems).where(eq(insulationSystems.status, "PUBLISHED"));
  // 顺手记下已发布系统名，后续「可选类别」清单据此校验是否漏项
  rememberSystemNames(systems.map(item => item.name));
  const region = delta ? resolveDeltaRegion(delta, published, message) : null;
  const building = delta ? resolveDeltaBuildingType(delta) : { include: false } as const;
  const current = await getSelectionTask(ctx);
  // 先让模型增量走完既有的接地校验（比较符按原话校正），再用确定性 K 补空缺
  const modelPatch = delta
    ? selectionPatchFromDelta(delta, {
        ...(region ? { regionCode: region.code, regionResolution: region.resolution } : {}),
        ...(building.include ? { buildingType: building.value } : {}),
        parts: resolveDeltaParts(delta, systems)
      })
    : {};
  const mergedParts = mergeExplicitTargetK(
    explicitK,
    explicitMode,
    modelPatch.parts ?? [],
    current?.parts.map(part => ({
      applicationPart: part.applicationPart,
      targetK: part.targetK,
      targetKSource: part.targetKSource
    })) ?? []
  );
  const patch: SelectionTaskPatch = { ...modelPatch };
  if (mergedParts.length) patch.parts = mergedParts;
  const hasChange = patch.regionCode !== undefined || patch.regionResolution !== undefined
    || patch.buildingType !== undefined || patch.comparisonRequested !== undefined || (patch.parts?.length ?? 0) > 0;
  const dto = hasChange
    ? await applySelectionTaskPatch(ctx, patch, current?.revision ?? 1)
    : current ?? await applySelectionTaskPatch(ctx, {}, 1);
  const followUp = [region?.note, "note" in building ? building.note : null, dto.progress.nextAsk?.text].filter(Boolean).join("。");
  return {
    dto,
    followUp,
    blockedFormal: !dto.progress.canEnterStep4,
    applied: hasChange
  };
}

/**
 * 把确定性解析出的目标 K / 计算方式合进部位补丁。
 *
 * 三条约束：
 * 1. 模型已给同部位同字段时不覆盖（模型可能同时带了算法等其它字段）；
 * 2. 原话没点名部位、而任务只有一个部位时，归给它——这是唯一无歧义的情况；
 * 3. 有多个部位又没点名部位时不填，宁可再问一句，也不把屋面的 K 写到外墙。
 */
function mergeExplicitTargetK(
  explicit: ReturnType<typeof parseExplicitTargetK>,
  explicitMode: ReturnType<typeof parseExplicitCalculationMode>,
  modelParts: SelectionPartPatch[],
  existingParts: Array<{
    applicationPart: "EXTERNAL_WALL" | "ROOF";
    targetK: number | null;
    targetKSource: string | null;
  }>
): SelectionPartPatch[] {
  if (!explicit.length && !explicitMode) return modelParts;
  const merged = modelParts.map(part => ({ ...part }));
  const onlyPart = existingParts.length === 1 ? existingParts[0]!.applicationPart : null;

  for (const item of explicit) {
    const partKey = item.applicationPart ?? onlyPart;
    if (!partKey) continue;
    const target = merged.find(part => part.applicationPart === partKey);
    if (target) {
      if (target.targetK != null) continue;
      target.targetK = item.targetK;
      target.targetKComparator = item.comparator;
      target.targetKSource = "USER_INPUT";
      continue;
    }
    // 该部位本轮没被提到：只有任务里已存在此部位时才补，避免凭空造出屋面
    if (!existingParts.some(part => part.applicationPart === partKey)) continue;
    merged.push({
      applicationPart: partKey,
      targetK: item.targetK,
      targetKComparator: item.comparator,
      targetKSource: "USER_INPUT"
    });
  }

  if (explicitMode) {
    // 「按当量计算」通常不重复说部位：优先补到唯一未定的那一条，其次按任务里唯一的部位新建
    const candidates = merged.filter(part => part.calculationMode === undefined);
    const target = candidates.length === 1
      ? candidates[0]
      : (onlyPart ? merged.find(part => part.applicationPart === onlyPart) : undefined);
    if (target && target.calculationMode === undefined) {
      target.calculationMode = explicitMode;
    } else if (!target && onlyPart && existingParts.some(part => part.applicationPart === onlyPart)) {
      // 本轮只说了算法、没提部位：挂到任务里唯一的那个部位，否则这一句会晚一轮才生效
      merged.push({ applicationPart: onlyPart, calculationMode: explicitMode });
    }
  }

  return merged;
}

/**
 * 从整句里直接认城市，不依赖句式。
 *
 * 之前只看模型抽出的 cityText，客户说「我手上有个杭州的办公楼项目」这种长句时，
 * 抽不出来就反问「还缺城市」，而城市明明就在句子里。
 * 这里拿地区表逐个比对（按名称长度从长到短），命中最长的那个，避免「杭州」误配「杭州湾」。
 */
function findRegionTextInMessage(message: string, rows: RegionLike[]): string | null {
  const candidates: string[] = [];
  for (const row of rows) {
    if (row.name && row.name.length >= 2) candidates.push(row.name);
    if (row.shortName && row.shortName.length >= 2) candidates.push(row.shortName);
    for (const alias of row.aliases ?? []) if (alias.length >= 2) candidates.push(alias);
  }
  const hit = [...new Set(candidates)]
    .filter(name => message.includes(name))
    .sort((a, b) => b.length - a.length)[0];
  return hit ?? null;
}

function resolveDeltaRegion(delta: SelectionDelta, rows: RegionLike[], message?: string) {
  // 模型没抽到城市时，用整句去地区表里兜底认
  const cityText = delta.cityText ?? (message ? findRegionTextInMessage(message, rows) : null);
  if (!cityText) return null;
  const found = resolveRegion(cityText, rows);
  if (found.status === "RESOLVED") return { code: found.code, resolution: "RESOLVED" as const, note: found.needsConfirmation ? `请确认是不是${found.provinceName ?? ""}${found.name}` : null };
  if (found.status === "AMBIGUOUS") {
    return { code: null, resolution: "AMBIGUOUS" as const, note: `「${cityText}」对应多个城市：${found.candidates.map(item => item.name).join("、")}，请选一个` };
  }
  return { code: null, resolution: "UNVERIFIED" as const, note: `「${cityText}」还没有已发布的城市映射，不能据此推断气候区或标准限值` };
}

function resolveDeltaBuildingType(delta: SelectionDelta) {
  if (!delta.buildingTypeText) return { include: false as const, value: null, note: null as string | null };
  const found = resolveBuildingType(delta.buildingTypeText);
  if (found.status === "RESOLVED") {
    return { include: true as const, value: found.value, note: found.needsConfirmation ? "这个业态先按公共建筑记录，你可以改成居住建筑" : null };
  }
  const note = found.reason === "PARENT_CATEGORY"
    ? "「民用建筑」同时包含居住和公共，请再选一次"
    : found.reason === "OUT_OF_SCOPE"
      ? "第一版只做居住建筑和公共建筑"
      : null;
  return { include: false as const, value: null, note };
}


/**
 * 客户按序号选体系：「第二个」「7和8」「1、3」。
 * 清单来自上一轮助手列的「1. X、2. Y…」，这里只认序号，不猜名称。
 */
const CN_NUMERALS: Record<string, string> = { 一: "1", 二: "2", 两: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10" };

/**
 * 把候选清单渲染成「1. X 2. Y…」。
 * 以前最多列 8 套、后面补一句「（共 9 套，这里列前 8 套）」——客户看不懂这句话，
 * 而且第 9 套既没编号也没名字，想说也说不了。现在按真实数量列全（上限放宽到 12 套），
 * 真超过 12 套才提示「还有几套未列出，说名字我直接查」。
 */
export function formatChoiceList(names: ReadonlyArray<string>, limit = 12) {
  const all = [...new Set(names.map(name => String(name ?? "").trim()).filter(Boolean))];
  const shown = all.slice(0, limit);
  const lines = shown.map((name, index) => `${index + 1}. ${name}`).join("\n");
  const hidden = all.length - shown.length;
  const tail = hidden > 0
    ? `\n\n还有 ${hidden} 套没列出来，直接说系统名称我帮你查。`
    : "";
  return `${lines}${tail}\n\n说名称或序号都行，想全看就说「都要」。`;
}

export function ordinalsInMessage(message: string) {
  // 「第一个」是中文数字，先转成阿拉伯再解析
  let text = message.trim();
  if (text.length > 12) return [];
  text = text.replace(/[一二两三四五六七八九十]/g, char => CN_NUMERALS[char] ?? char);
  const result = new Set<number>();
  /**
   * 「我想要 1型 2型 3型」是在报清单里的三个序号。
   * 只认单个型号时这句会被拿去全库搜「I型」，把薄抹灰三套换成预制混凝土三套。
   */
  {
    const typedNumbers = [...text.matchAll(/(\d{1,2})\s*型/g)].map(match => Number(match[1]));
    if (typedNumbers.length >= 2) for (const value of typedNumbers) result.add(value);
  }
  /**
   * 「我想要 1型 2型 3型」是在报清单里的三个序号。
   * 只认单个型号时这句会被拿去全库搜「I型」，把薄抹灰三套换成预制混凝土三套。
   */
  {
    const typedNumbers = [...text.matchAll(/(\d{1,2})\s*型/g)].map(match => Number(match[1]));
    if (typedNumbers.length >= 2) for (const value of typedNumbers) result.add(value);
  }
  /**
   * 「1 2 3型的」「1、2、3型」：多个序号共享末尾一个「型」字。
   * 之前只认到紧挨着「型」的那个 3 被当成型号排掉，客户明明报了三套，系统只收下 1、2 两套。
   */
  {
    const shared = /(\d{1,2}(?:\s*(?:[、,，和跟与]|\s)\s*\d{1,2})+)\s*型/.exec(text);
    if (shared) for (const match of shared[1]!.matchAll(/\d{1,2}/g)) result.add(Number(match[0]));
  }
  for (const match of text.matchAll(/第\s*(\d{1,2})\s*(?:个|套|项|条)?/g)) result.add(Number(match[1]));
  /**
   * 「1型的那个」指的是上一轮清单里的第 1 项，不是型号。
   * 原来一律把「数字+型」当型号排除，客户这么回答就会被拿去全库搜「I型」，
   * 结果列出一堆他没选过的系统，后面全按错系统算。
   */
  for (const match of text.matchAll(/(\d{1,2})\s*型\s*的?\s*(?:那个|这个|那套|这套)/g)) result.add(Number(match[1]));
  // 只回「2型」「Ⅲ型」两个字时，报的是清单序号，不是型号
  if (/^\s*\d{1,2}\s*型\s*$/.test(text)) result.add(Number(text.trim().replace(/\D/g, "")));
  // 罗马数字型号同理：「Ⅲ型」= 清单第 3 项
  const romanOnly = /^\s*([ⅠⅡⅢⅣⅤ])\s*型\s*$/.exec(text);
  if (romanOnly) {
    const romanToNumber: Record<string, number> = { Ⅰ: 1, Ⅱ: 2, Ⅲ: 3, Ⅳ: 4, Ⅴ: 5 };
    const value = romanToNumber[romanOnly[1]!];
    if (value) result.add(value);
  }
  // 只回「2型」两个字时，同样是在报清单序号，不是型号
  if (/^\s*\d{1,2}\s*型\s*$/.test(text)) result.add(Number(text.trim().replace(/\D/g, "")));
  // 型号里的数字（「3型」「Ⅲ型」）不是序号，必须排除
  for (const match of text.matchAll(/(?:^|[^\d.])(\d{1,2})(?!\s*型)(?:\s*(?:和|跟|与|、|,|，)\s*(\d{1,2})(?!\s*型))?(?:\s*(?:套|个|项))?(?![\d.])/g)) {
    result.add(Number(match[1]));
    if (match[2]) result.add(Number(match[2]));
  }
  return [...result].filter(value => value >= 1 && value <= 20);
}

/**
 * 下一句要问的问题常常自带「收到您的信息了。」这类开场，
 * 直接拼在「好的，按 3 套体系一起查。」后面会变成两句客套话叠在一起。
 */
function cleanNextAsk(text?: string | null) {
  /**
   * 下一句自带的开场不止「收到您的信息了」一种，
   * 还有「好的，已经了解您的墙体信息了。」——只清前者仍会拼出两句客套话。
   */
  return String(text ?? "")
    .replace(/^\s*(?:好的[，,]?\s*)?(?:收到您的信息了|(?:已经)?了解您的?[^。]{0,8}信息了)[，。！!]?\s*/u, "")
    .trim();
}

function systemNamesInList(assistantText: string) {
  const items: string[] = [];
  for (const match of assistantText.matchAll(/(\d{1,2})\.\s*([^、，,？\n]{4,60}?)(?=\s*(?:、|\d{1,2}\.|等|？|$))/g))
    items.push(match[2]!.trim());
  return items;
}

function mentionedParts(message: string) {
  // 先归一化同义说法（屋檐/外墙面/屋mian），再判断部位
  const text = normalizeDomainText(message);
  const parts: Array<"EXTERNAL_WALL" | "ROOF"> = [];
  if (/外墙|墙体/.test(text)) parts.push("EXTERNAL_WALL");
  if (/屋面/.test(text)) parts.push("ROOF");
  return parts;
}

function cityInMessage(message: string, rows: RegionLike[]) {
  const hits = rows.filter(row => [row.name, row.shortName, ...(row.aliases ?? [])]
    .some(name => Boolean(name && name.length >= 2 && message.includes(name))));
  const codes = [...new Set(hits.map(row => row.code))];
  if (codes.length === 1) return hits.find(row => row.code === codes[0]) ?? null;
  if (codes.length > 1) {
    // 「湖北省武汉」「湖北武汉」会同时命中省和市；具体到市才对，上面还要按市查标准
    const cities = hits.filter(row => /市$/.test(row.name));
    const shortest = [...cities].sort((left, right) => left.name.length - right.name.length)[0];
    if (shortest) {
      const sameCity = hits.filter(row => /市$/.test(row.name) && row.name.length === shortest.name.length);
      return new Set(sameCity.map(row => row.code)).size === 1 ? shortest : null;
    }
  }
  return null;
}

export type AbsorbSelectionResult = {
  hold: string | null;
  recommendNow: boolean;
  /** 本轮客户给出、已记下的条件（用于回话里先确认，避免「说了像没说」） */
  acknowledged?: string;
  /**
   * 本轮落库后的最新任务状态。
   * selectionTurn 在本函数之前计算，改城市这类「只在本函数内识别」的变更不会出现在它的 dto 里，
   * 若仍用旧 dto 推送，界面会显示旧城市而库里已改——用户以为没生效。
   */
  dto: Awaited<ReturnType<typeof getSelectionTask>>;
};

/** 把这句话里已经说清的城市、建筑类型、传热阻和计算方法写进选型。条件没齐时只问下一句，齐了就去查产品。 */
export async function absorbCustomerSelection(ctx: SelectionTaskContext, message: string): Promise<AbsorbSelectionResult | null> {
  /**
   * 问「执行哪个标准」「限值是多少」这类合规问题不走选型吸收：
   * 它们只需要地区 + 建筑类型去查限值，一旦被当成选型，就会被追问「要做哪套系统」，
   * 客户其实想先知道标准要求，并不是在选方案。
   */
  if (isThermalComplianceIntent(message)) return null;
  const looksLikeSelection = (text => /外墙|屋面|传热|要做保温|做保温|当量|分层|保温|方案|项目/.test(text))(normalizeDomainText(message));
  const existing = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id).catch(() => null);
  const published = await ctx.app.db.select({
    code: regions.code, name: regions.name, shortName: regions.shortName, provinceName: regions.provinceName,
    aliases: regions.aliases, climateZoneCode: regions.climateZoneCode, nationalCode: regions.nationalCode,
    lifecycle: regions.lifecycle, supersededByCode: regions.supersededByCode
  }).from(regions).where(eq(regions.status, "PUBLISHED"));
  const systems = await ctx.app.db.select({ id: insulationSystems.id, name: insulationSystems.name })
    .from(insulationSystems).where(eq(insulationSystems.status, "PUBLISHED"));
  const city = cityInMessage(normalizeDomainText(message), published);
  const building = resolveBuildingType(message);
  const partCodes = mentionedParts(message);
  /**
   * 门槛要放在解析之后：客户第一句常常只给一项（「武汉」「住宅」），
   * 先按关键词拦一道会把纯地名、纯类型直接丢掉，之后就永远卡在「还缺城市」。
   */
  if (!existing && !looksLikeSelection && !city && building.status !== "RESOLVED" && partCodes.length === 0) return null;
  const current = existing ? selectionTaskDto(existing.task, existing.parts) : await startSelectionTask(ctx);
  /**
   * 厂房、车间、仓库属于工业建筑，当前选型只覆盖民用与公共建筑。
   * 以前这里什么都不说，只是反复问「民用还是公建」，客户会以为系统没听懂。
   */
  if (building.status === "NEEDS_FOLLOW_UP" && building.reason === "OUT_OF_SCOPE") {
    return {
      acknowledged: "",
      hold: "厂房、车间这类属于工业建筑，目前这套选型只覆盖民用（居住）和公共建筑。"
        + "如果这个项目里有配套的办公、宿舍或门卫房，告诉我按公共建筑还是居住建筑算，我接着往下选。",
      recommendNow: false,
      dto: current
    };
  }
  /**
   * 「按Ⅲ型出报告」里的「Ⅲ型」不是要换系统，是在指定报告对象。
   * 这里先放行，别让系统匹配把「出报告」这句吃掉。
   */
  const wantsReportNow = /(生成|出|做|整理成|弄)(一?份|个)?(正式|方案)?报告|报告吧|报告发我/.test(message);
  let named = wantsReportNow ? [] : matchPublishedSystems(message, systems, partCodes[0] ?? current.parts[0]?.applicationPart);
  /**
   * 多系统收窄：「只看Ⅲ型的」是在已选范围内过滤，
   * 不能拿到全库去搜「Ⅲ型」——那样会捞出一堆客户没选过的系统（夹心板、保温外墙板）。
   */
  // 注意：不能加 !named.length——「只看Ⅲ型的」里的「Ⅲ型」本身会被匹配成 2 套别的系统，
  // 那样收窄分支永远进不来，客户就又看到一堆没选过的夹心板。
  if (/只看|只要|就要|仅看|单看|就按/.test(message) && message.length <= 20) {
    const scopeIds = new Set(current.parts.flatMap((part: { systemScope?: string[] }) => part.systemScope ?? []));
    const scopeNames = [...new Set(current.parts.flatMap((part: { systemScopeNames?: string[] }) => part.systemScopeNames ?? []))];
    const wantType = message.match(/[ⅠⅡⅢⅣ]+型|CB型/i)?.[0] ?? "";
    if (scopeIds.size > 1 && wantType) {
      const kept = systems.filter(item => scopeIds.has(item.id) && item.name.includes(wantType));
      if (kept.length && kept.length < scopeIds.size) {
        const scope = kept.map(item => item.id);
        const names = kept.map(item => item.name);
        const allParts = current.parts.map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => part.applicationPart);
        // 这里 patch 还没声明，单独构造一份，只带部位条件（收窄不涉及城市/建筑类型变更）
        const narrowingPatch: SelectionTaskPatch = {
          parts: (allParts.length ? allParts : ["EXTERNAL_WALL" as const]).map(applicationPart => ({
            applicationPart, systemScope: scope, systemScopeNames: names
          }))
        };
        const next = await applySelectionTaskPatch(ctx, narrowingPatch, current.revision);
        return {
          hold: `好的，只看 ${kept.length} 套${wantType}的：${names.join("、")}。${next.progress.nextAsk?.text ?? ""}`,
          recommendNow: false,
          dto: next
        };
      }
    }
  }

  /**
   * 「1型和2型有什么区别」是在问差异，不是选型。
   * 这类问题不走选型流程（否则要么被当成多选、要么被反问选哪一套），
   * 直接放行交给模型，用它对这几类型号的理解来解释差别。
   */
  if (isSystemDifferenceQuestion(message)) return null;

  /**
   * 客户说的系统根本不存在时，要明确告诉他「没有这个」，并给出可选类别。
   * 之前这里什么都不匹配，客户只会反复收到「你要做什么系统」，不知道是自己说错了还是系统没有。
   */
  if (!named.length && !partCodes.length) {
    const cleaned = message.replace(/[\s，。！？、,.!?]/g, "");
    /**
     * 只在「客户像是在报系统名」时才提示：短句、且不含部位/项目/动词。
     * 否则「屋面保温这块想请你给个方案」这类描述也会被当成系统名拦下来。
     */
    /**
     * 「分层的把」「按当量算」这类是在说计算口径，不是报系统名，
     * 否则会被这段兜底拦下来，回一句「没有找到这个系统」。
     */
    const describing = /项目|方案|怎么|推荐|外墙|屋面|屋顶|楼|厂房|住宅|公建|做|要|当量|分层|计算|口径|传热系数/.test(message);
    const looksLikeSystem = /系统|保温|板|灰|能|层/.test(message) && !describing
      && cleaned.length >= 2 && cleaned.length <= 8;
    if (looksLikeSystem) {
      const categoryKeys = ["薄抹灰", "超低能耗", "复合外模板", "装饰板", "加气混凝土", "预制混凝土", "金属面夹芯", "复合保温板外墙"];
      const categories = categoryKeys.filter(key => systems.some(item => item.name.includes(key)));
      /**
       * 客户说的词本身就是类别名（「装饰板」）时，系统里确实有这一类，
       * 不能回「没有找到装饰板」——提示里的可选列表明明就写着装饰板。
       */
      const hitCategory = categoryKeys.find(key => cleaned.includes(key));
      if (hitCategory) {
        const families = systems.filter(item => item.name.includes(hitCategory)).map(item => item.name);
        if (families.length) {
          return {
            acknowledged: "",
            hold: `「${hitCategory}」这一类有 ${families.length} 套：\n\n${formatChoiceList(families)}`,
            recommendNow: false,
            dto: current
          };
        }
      }
      if (categories.length) {
        return {
          acknowledged: "",
          hold: `没有找到「${cleaned}」对应的系统方案。目前可选的是这几类：${categories.join("、")}。您说的是哪一类？或者直接说系统全名也行。`,
          recommendNow: false,
          dto: current
        };
      }
    }
  }

  /**
   * 上一轮列了清单、客户直接报序号时，按清单取体系。
   * 之前这里没有任何处理，客户说「7和8」会被当成闲聊，然后又被问「你要做什么系统」。
   */
  // 序号优先：「第一个的 1型」里既有序号又有型号，必须按客户正在看的清单取，
  // 否则「1型」会把全部 1 型体系捞出来，和上一轮的清单完全对不上。
  {
    const ordinals = ordinalsInMessage(message);
    if (ordinals.length) {
      try {
        const recent = await ctx.app.db.select({ content: aiMessages.content }).from(aiMessages)
          .where(and(eq(aiMessages.conversationId, ctx.conversation.id), eq(aiMessages.role, "ASSISTANT")))
          .orderBy(desc(aiMessages.createdAt)).limit(3);
        const listing = recent.map(row => String(row.content ?? "")).find(text => /这几套里的哪些|可以选这几套/.test(text));
        const list = listing ? systemNamesInList(listing) : [];
        const picked = ordinals.map(index => list[index - 1]).filter((name): name is string => Boolean(name));
        const matched = systems.filter(item => picked.some(name => item.name === name || item.name.includes(name) || name.includes(item.name)));
        if (matched.length) named = matched.slice(0, 8);
      }
      catch { /* 序号解析失败就退回正常流程 */ }
    }
  }
  const patch: Parameters<typeof applySelectionTaskPatch>[1] = {};
  if (city && city.code !== current.regionCode) {
    patch.regionCode = city.code;
    patch.regionResolution = "RESOLVED";
  }
  if (building.status === "RESOLVED" && building.value !== current.buildingType) patch.buildingType = building.value;
  // 「Ⅰ型和Ⅱ型都看看」属于明确多选，不能当成歧义去反问选哪一套
  // 序号报了多个（「7和8」）同样属于明确多选
  /**
   * 客户说「夹心板那种」「超低能耗那个系统」时，指的是这一整类，不是要挑型号。
   * 以前一律反问「您说的是这几套里的哪些」，客户不回答就一直卡在选系统上——
   * 真实客户往往接着说 K 值或口径，于是整轮对话死在同一个问题上。
   * 归类词 + 套数不多时，直接按这几套一起查。
   */
  // 型号不止罗马数字和数字：G 型、Y 型、CB 型都是明确指定，不能当成「整类都要」
  const mentionsSpecificType = /[ⅠⅡⅢⅣⅤ]型|[A-Za-z]{1,2}\s*型|\d\s*型|第\s*\d+\s*个|[一二三四五六七八九十]\s*个/.test(message);
  // 「超低能耗那个」「这类」是指代整类，套数再多也按整类查；否则套数多时仍反问收窄
  const categoryPronoun = /那个|那种|这种|这类|那类|这几[种类]|这几个/.test(message);
  const categoryWhole = named.length > 1 && !mentionsSpecificType
    && (named.length <= 4 || categoryPronoun);
  const multiRequested = named.length > 1 && (wantsMultipleSystems(message) || ordinalsInMessage(message).length > 1 || categoryWhole);
  if (process.env.SEL_DEBUG) console.warn("SEL_DEBUG", JSON.stringify({ named: named.map(n => n.name), multiRequested, msg: message }));
  if (partCodes.length || named.length === 1 || multiRequested) {
    const targets = partCodes.length ? partCodes : current.parts.map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => part.applicationPart);
    const chosen = targets.length ? targets : ["EXTERNAL_WALL" as const];
    const scope = multiRequested ? named.map(item => item.id) : named.length === 1 ? [named[0]!.id] : null;
    patch.parts = chosen.map((applicationPart: "EXTERNAL_WALL" | "ROOF") => ({
      applicationPart,
      ...(scope ? { systemScope: scope } : {}),
      // 名字一起存：ID 是知识库解析出的虚拟 ID，别处反查不到
      ...(scope ? { systemScopeNames: named.filter(item => scope.includes(item.id)).map(item => item.name) } : {})
    }));
  }
  // 多选已写入条件，立刻落库返回：后面的单体系分支会把 scope 覆盖掉
  if (multiRequested) {
    const next = await applySelectionTaskPatch(ctx, patch, current.revision);
    if (process.env.SEL_DEBUG) console.warn("MULTI_RESULT", JSON.stringify({
      patchParts: (patch.parts ?? []).map(p2 => ({ part: p2.applicationPart, scope: p2.systemScope?.length ?? 0 })),
      resultParts: next.parts.map(p2 => ({ part: p2.applicationPart, scope: p2.systemScope?.length ?? 0, names: (p2 as { systemScopeNames?: string[] }).systemScopeNames?.length ?? 0 })),
      nextAsk: next.progress.nextAsk?.text ?? null
    }));
    return {
      hold: `好的，按 ${named.length} 套体系一起查。${cleanNextAsk(next.progress.nextAsk?.text)}`,
      recommendNow: false,
      dto: next
    };
  }

  const ask = current.progress.nextAsk;
  // 首轮一句话里同时给了体系+K+口径时，部位还没建出来，这里必须兜底到默认部位，
  // 否则 K 和口径会被静默丢掉，客户反而被追问"传热系数是多少"。
  const fallbackPart = { applicationPart: partCodes[0] ?? "EXTERNAL_WALL" as const };
  const missingK = current.parts.find((part: { targetK: number | null }) => part.targetK == null) ?? current.parts[0] ?? fallbackPart;
  const missingMode = current.parts.find((part: { calculationMode: string | null }) => part.calculationMode == null) ?? current.parts[0] ?? fallbackPart;
  const lastAssistant = await lastAssistantText(ctx);
  /**
   * 上一条给了体系清单，客户回「第2个 / 2 / 第二套」时直接按序号选中，
   * 不能把它当成裸数字传热系数去反问——那等于文案里说的「说序号也行」没有兑现。
   */
  const ordinal = /^\s*(?:第)?\s*([1-9]\d?)\s*(?:个|套|号)?\s*[。.!！]?\s*$/.exec(message);
  if (ordinal && /可以选这几套体系|这几套里的哪些|最接近的是这几套|其中的哪一套/.test(lastAssistant)) {
    const listed = [...lastAssistant.matchAll(/(\d{1,2})\.\s*([^、。\n]+)/g)]
      .map(item => ({ index: Number(item[1]), name: (item[2] ?? "").trim() }))
      .filter(item => item.name.length > 0);
    const wanted = listed.find(item => item.index === Number(ordinal[1]));
    const system = wanted ? systems.find(item => item.name === wanted.name) : undefined;
    if (system) {
      mergePartPatch(patch, {
        applicationPart: partCodes[0] ?? current.parts[0]?.applicationPart ?? "EXTERNAL_WALL",
        systemScope: [system.id]
      });
      const next = await applySelectionTaskPatch(ctx, patch, current.revision);
      return { hold: `好的，按「${system.name}」来。${cleanNextAsk(next.progress.nextAsk?.text)}`, recommendNow: false, dto: next };
    }
  }
  /**
   * 上一条在追问「是这几套里的哪些」，客户回「都要 / 是 / 全」时按整选处理，
   * 而不是当成没听懂再问一遍。
   */
  if (/这几套里的哪些|最接近的是这几套|其中的哪一套/.test(lastAssistant) && /^(都|全|全部|都要|全要|是|对|没错|可以|行)/.test(message.trim())) {
    const listed = [...lastAssistant.matchAll(/(\d{1,2})\.\s*([^、。？\n]+)/g)]
      .map(item => (item[2] ?? "").trim())
      .filter(Boolean);
    const picked = systems.filter(item => listed.includes(item.name));
    if (picked.length) {
      /**
       * 「都要」要覆盖任务里的每一个部位。
       * 之前只写了第一个部位，任务有「外墙 + 屋面」时屋面一直空着，
       * 于是刚说完「按 7 套体系查」紧接着又问「你要做什么系统」，自相矛盾。
       */
      const scope = picked.map(item => item.id);
      const scopeNames = picked.map(item => item.name);
      const targets = partCodes.length
        ? partCodes
        : current.parts.map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => part.applicationPart);
      const chosen = targets.length ? targets : ["EXTERNAL_WALL" as const];
      patch.parts = chosen.map((applicationPart: "EXTERNAL_WALL" | "ROOF") => ({
        applicationPart, systemScope: scope, systemScopeNames: scopeNames
      }));
      const next = await applySelectionTaskPatch(ctx, patch, current.revision);
      return {
        hold: `好的，按 ${picked.length} 套体系一起查。${cleanNextAsk(next.progress.nextAsk?.text)}`,
        recommendNow: false,
        dto: next
      };
    }
  }
  const confirming = /是不是传热(?:阻|系数)/.test(lastAssistant);
  const confirmed = confirming && confirmsHeatTransferCoefficient(message);
  const denied = confirming && /^(不|不是|不对|不是的|不行)/.test(message.replace(/[。！!？?，,、\s]/g, ""));
  const confirmedNumber = Number(/这个(\d+(?:\.\d+)?)[，,]?\s*是不是传热(?:阻|系数)/.exec(lastAssistant)?.[1]);
  const namedCoefficient = readNamedCoefficient(message);
  // 只把「N型」片段剔除，不能因为出现型号就把句子里的 K 值一起屏蔽掉
  const messageWithoutType = message.replace(/[123一二三ⅠⅡⅢ]\s*型/g, " ");
  const bareCoefficient = readBareResistance(messageWithoutType);
  // 系统正在问 K 时，客户只答一个数字就是答案，要直接落库；
  // 以前 bareCoefficient 只用于反问，收下之后又被丢掉，导致反复问同一句。
  const waitingK = current.parts.length > 0
    && current.parts.every((part: { systemScope?: string[] }) => (part.systemScope?.length ?? 0) > 0)
    && (missingK as { targetK?: number | null })?.targetK == null;
  const bareAccepted = waitingK ? bareCoefficient : null;
  /**
   * 「改成0.30」这种改值说法：既没有「传热系数」字样，也不是纯数字，
   * 之前两个解析都落空，于是被反问「这个 0.30 是不是传热系数」。
   * 只要明确是改值、且数字不是型号（Ⅲ型/0.30 之外的 3），就直接当新的 K。
   */
  const changeNumber = /改成|改为|调整成|调成/.test(message) && !/[ⅠⅡⅢⅣ]型|型板|系统名|当量|分层/.test(message)
    ? Number((message.match(/(\d+(?:\.\d+)?)/) ?? [])[1])
    : Number.NaN;
  const resistance = namedCoefficient ?? bareAccepted
    ?? (Number.isFinite(changeNumber) && changeNumber > 0 && changeNumber < 10 ? changeNumber : null)
    ?? (confirmed && Number.isFinite(confirmedNumber) && confirmedNumber > 0 ? confirmedNumber : null);
  if (!denied && resistance != null && missingK && (namedCoefficient != null || confirmed || bareAccepted != null || Number.isFinite(changeNumber))) {
    mergePartPatch(patch, { applicationPart: missingK.applicationPart, targetK: resistance, targetKComparator: "LTE", targetKSource: "USER_INPUT" });
  }
  const equivalent = message.includes("当量");
  const layered = message.includes("分层");
  if (!denied && (ask?.kind === "calculationMode" || /当量|分层/.test(message)) && missingMode && equivalent !== layered) {
    mergePartPatch(patch, { applicationPart: missingMode.applicationPart, calculationMode: equivalent ? "EQUIVALENT" : "LAYERED" });
  }
  const changed = patch.regionCode !== undefined || patch.buildingType !== undefined || (patch.parts?.length ?? 0) > 0;
  /**
   * 客户乱序报条件时（先给 K、后选体系），数据其实都记下了，
   * 但回复还在问「你要做什么系统」，客户会以为白说了。这里把本轮收到的说清楚。
   */
  const ackParts: string[] = [];
  if (city) ackParts.push(`城市 ${city.name}`);
  if (building.status === "RESOLVED") ackParts.push(building.value === "RESIDENTIAL" ? "居住建筑" : "公共建筑");
  if ((patch.parts?.length ?? 0) > 0 && named.length === 1) ackParts.push(named[0]!.name);
  if (resistance != null && (namedCoefficient != null || confirmed || bareAccepted != null)) ackParts.push(`传热系数 ${resistance}`);
  if (equivalent !== layered && (message.includes("当量") || message.includes("分层"))) ackParts.push(equivalent ? "当量计算" : "分层计算");
  const ack = ackParts.length ? `好的，${ackParts.join("、")}记下了。` : "";
  const dto = changed ? await applySelectionTaskPatch(ctx, patch, current.revision) : current;
  if (named.length > 1 && !multiRequested) {
    const all = [...new Set(named.map(item => item.name))];
    return {
      acknowledged: ack,
      hold: `您说的是这几套里的哪些？\n\n${formatChoiceList(all)}`,
      recommendNow: false,
      dto
    };
  }
  if (dto.progress.canEnterStep4) return { acknowledged: ack, hold: null, recommendNow: equivalent !== layered || dto.parts.every((part: { calculationMode: string | null }) => part.calculationMode != null), dto };
  if (denied) return { acknowledged: "", hold: "好的，这个数我先不记。麻烦您再提供一下传热系数。", recommendNow: false, dto };
  /**
   * 纯数字要不要反问，取决于「上一句是不是我自己在问 K」。
   * 系统刚问「传热系数要求是多少」，客户答「0.45」，再反问一遍就是自说自话。
   * 只有在他忽然丢一个数字、上下文不明时才需要确认。
   */
  const askedKLastTurn = await (async () => {
    try {
      // 本轮助手消息已建但内容为空，必须跳过，否则永远查到空串
      const recent = await ctx.app.db.select({ content: aiMessages.content }).from(aiMessages)
        .where(and(eq(aiMessages.conversationId, ctx.conversation.id), eq(aiMessages.role, "ASSISTANT")))
        .orderBy(desc(aiMessages.createdAt)).limit(4);
      const last = recent.find(item => (item.content ?? "").trim().length > 0);
      return /传热系数[^。？\n]{0,14}(多少|要求|呢|是)/.test(last?.content ?? "");
    }
    catch { return false; }
  })();
  // 状态判断比翻聊天记录可靠：体系已选、K 还空，说明系统正在等客户报 K
  const waitingForK = current.parts.length > 0
    && current.parts.every((part: { systemScope?: string[] }) => (part.systemScope?.length ?? 0) > 0)
    && (missingK as { targetK?: number | null })?.targetK == null;
  if (process.env.SEL_DEBUG) console.warn("BARE_K", JSON.stringify({ bareCoefficient, namedCoefficient, equivalent, layered, askedKLastTurn, waitingForK, parts: current.parts.length }));
  if (bareCoefficient != null && namedCoefficient == null && !equivalent && !layered && !askedKLastTurn && !waitingForK)
    return { hold: `您说的这个${String(bareCoefficient)}，是不是传热系数？`, recommendNow: false, dto };
  /**
   * 上一轮在问体系名、这一轮又没给出体系名时，才提示"名字没对上"。
   * 但如果这一轮用户给的是 K / 算法 / 部位这些**别的进度**（例如"外墙 K 不超过 0.10"），
   * 说明他在推进别的字段，不能拿"体系名没对上"去堵他。
   */
  /**
   * 客户问「有哪些系统」时，必须先把可选项列出来——他正是因为不知道才问的。
   * 这段放在 advancedSomethingElse 之前：说了「外墙」这类部位词也算推进了字段，
   * 但客户真正要的是清单，不能被后续分支吞掉。
   */
  const askingForSystemList = ask?.kind === "system" && named.length === 0 && systems.length > 0
    && /不知道|不清楚|有哪些|有什么|都有什么|哪个好|推荐|随便|你选|不懂|没概念/.test(message);
  if (askingForSystemList) {
    const label = (partCodes[0] ?? current.parts[0]?.applicationPart ?? "EXTERNAL_WALL") === "ROOF" ? "屋面" : "外墙";
    const list = systems.slice(0, 6).map(item => item.name);
    return {
      hold: `${label}现在可以选这几套体系：${list.map((name, index) => `${index + 1}. ${name}`).join("、")}。您说名称或说序号都行，我再按您选的查档位。`,
      recommendNow: false,
      dto
    };
  }
  const advancedSomethingElse = namedCoefficient != null || bareCoefficient != null
    || parseExplicitTargetK(message).length > 0 || equivalent || layered || partCodes.length > 0;
  // 首轮对话时上一条是欢迎语，没有「哪套系统」字样，不能因此跳过追问与兜底
  // 只在客户确实在说体系（带“系统/体系/板/型”）时才追问或兜底；
  // 只说「外墙做保温」是描述部位，不能被当成体系没对上
  const mentionsSystemWord = /系统|体系|板|[123]型|一型|二型|三型/.test(message);
  const askingSystem = named.length === 0 && (mentionsSystemWord || (ask?.kind === "system" && /不知道|不清楚|有哪些|有什么|哪个好|推荐/.test(message)));
  if (askingSystem && named.length === 0) {
    const closest = suggestClosestSystems(message, systems);
    if (closest.length) {
      return {
        hold: `您说的名字我没有精确对上，最接近的是这几套：${closest.map((item, index) => `${index + 1}. ${item.name}`).join("、")}。是其中的哪一套？`,
        recommendNow: false,
        dto
      };
    }
    return { hold: `这个名字我还没对上现有体系。目前可选的有：${systems.slice(0, 6).map(item => item.name).join("、")}。您说名称或序号都行。`, recommendNow: false, dto };
  }
  if (confirmed) return { hold: dto.progress.nextAsk?.text ?? "好的，传热系数记下了。接下来按当量计算，还是分层计算？", recommendNow: false, dto };
  return { hold: dto.progress.nextAsk?.text ?? null, recommendNow: false, dto };
}

function mergePartPatch(patch: Parameters<typeof applySelectionTaskPatch>[1], partPatch: NonNullable<Parameters<typeof applySelectionTaskPatch>[1]["parts"]>[number]) {
  const nextParts = [...(patch.parts ?? [])];
  const existingPart = nextParts.find(item => item.applicationPart === partPatch.applicationPart);
  if (existingPart) Object.assign(existingPart, partPatch);
  else nextParts.push(partPatch);
  patch.parts = nextParts;
}

async function lastAssistantText(ctx: SelectionTaskContext) {
  const [row] = await ctx.app.db.select({ content: aiMessages.content }).from(aiMessages)
    .where(and(eq(aiMessages.conversationId, ctx.conversation.id), eq(aiMessages.role, "ASSISTANT"), eq(aiMessages.status, "COMPLETED")))
    .orderBy(desc(aiMessages.createdAt)).limit(1);
  return row?.content ?? "";
}

function readNamedCoefficient(text: string) {
  // 「K 改成 0.35」「传热系数要求0.30」都要认；只写 K 时也算明确指标名
  if (!/传热系数|传热阻|传热係数|[Kk]\s*(?:值|要求|改成|改为|调到|调整为|不超过|小于|≤|<=|是|为|等于|=)/.test(text)) return null;
  const withoutType = text.replace(/(超低能耗用)?([A-Z0-9]{1,2}|[123]|一|二|三)型/g, " ");
  return singleCoefficient(withoutType);
}

function readBareResistance(text: string) {
  // 一句话里既说了口径又给了数字（「一型VICP薄抹灰 0.3 当量」）时，
  // 不能因为出现「当量/分层」就把数字扔掉；只把型号（1型/三型/Y型）当非数字处理
  if (/传热系数|传热阻/.test(text)) return null;
  // 「外墙 K 不超过 0.30」带了明确指标名，不属于"只给了一个数字"，不需要再确认
  if (parseExplicitTargetK(text).length) return null;
  return singleCoefficient(text);
}

function singleCoefficient(text: string) {
  const numbers = [...text.matchAll(/\d+(?:\.\d+)?/g)].map(item => Number(item[0])).filter(value => value > 0 && value <= 10);
  const unique = [...new Set(numbers)];
  return unique.length === 1 ? unique[0] : null;
}

function resolveDeltaParts(delta: SelectionDelta, systems: Array<{ id: string; name: string; code: string }>) {
  return delta.parts.flatMap(part => {
    const named = part.systemText ? systems.filter(item => item.name === part.systemText || item.code === part.systemText) : [];
    const uniqueIds = [...new Set(named.map(item => item.id))];
    return [{
      applicationPart: part.applicationPart,
      ...(part.systemText && uniqueIds.length === 1 ? { systemScope: uniqueIds } : {}),
      ...(part.targetK != null ? { targetK: part.targetK } : {}),
      ...(part.calculationMode ? { calculationMode: part.calculationMode } : {})
    }];
  });
}

