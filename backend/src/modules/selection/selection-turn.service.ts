import { isIdentityOrCapabilityQuestion } from "../../shared/identity-question.js";
import { and, desc, eq, inArray } from "drizzle-orm";
import { aiMessages, constructionSchemes, insulationSystems, regions } from "../../db/schema.js";
import { confirmsHeatTransferCoefficient } from "../ai/domain-clarification.js";
import { isThermalComplianceIntent } from "../../shared/ai-answer-contract.js";
import { isSystemDifferenceQuestion, matchPublishedSystems, suggestClosestSystems, wantsMultipleSystems } from "./selection-system-match.js";
import { explicitSpecClassIn, familyOfSystemName, formworkAliasNote, matchFamilyByText, pickRecommendedSystemsInFamily, resolveFamilyChoice } from "./system-families.js";
import { rememberSystemNames } from "./selection-task-progress.js";
import { parseExplicitTargetK } from "./selection-target-k-parse.js";
import { calculateCustomConstruction, formatCustomResult, missingHint, parseCustomLayers } from "../thermal/custom-construction-calculation.js";
import { parseExplicitCalculationMode } from "./selection-calc-mode-parse.js";
import { resolveBuildingType } from "../../shared/building-type.js";
import { normalizeDomainText } from "../../shared/domain-text-normalize.js";
import { resolveRegion, type RegionLike } from "../geo/region-resolver.js";
import { applySelectionTaskPatch, getSelectionTask, loadActiveTask, selectionTaskDto, startSelectionTask, type SelectionTaskContext } from "./selection-task.service.js";
import type { SelectionPartPatch, SelectionTaskPatch } from "./selection-part-merge.js";
import { clearsThicknessBound, describeThicknessBound, parseThicknessBound } from "./selection-thickness-parse.js";
import {
  selectionDeltaIsGrounded,
  selectionDeltaSchema,
  selectionPatchFromDelta,
  type SelectionDelta
} from "./selection-delta.js";

export async function applySelectionDeltaTurn(ctx: SelectionTaskContext, message: string, raw: unknown) {
  const parsed = selectionDeltaSchema.safeParse(raw);
  const activeForGrounding = parsed.success
    ? await getSelectionTask(ctx).catch(() => null)
    : null;
  const implicitPart = activeForGrounding && activeForGrounding.parts.length === 1
    ? activeForGrounding.parts[0]!.applicationPart
    : null;
  const delta = parsed.success && selectionDeltaIsGrounded(message, parsed.data, { implicitPart }) ? parsed.data : null;
  /**
   * 确定性兜底：客户说「外墙 K 不超过 0.30」时，模型是否抽出 targetK 不稳定，
   * 而旧的澄清规则又把 K 当成未知数字去反问，流程会卡死在第三步。
   * 指标名 + 比较词 + 数值齐备时直接采信原话；模型已给出同部位 K 时以模型为准。
   */
  /**
   * 建筑类型按字面兜底，且要参与「这句话值不值得处理」的判断。
   * 以前「民用建筑」单独一句时 delta 为空、又没有 K 和口径，函数在下面直接 return null，
   * 于是这句话被当成废话扔掉，下一轮又原样追问——实测客户说了三次还在问同一句。
   */
  const explicitBuilding: "RESIDENTIAL" | "PUBLIC" | null = (() => {
    if (/民用建筑|民用住宅|居住建筑|住宅|公寓|宿舍/.test(message)) return "RESIDENTIAL";
    if (/公共建筑|公建|办公|学校|医院|商业|商场|酒店|旅馆/.test(message)) return "PUBLIC";
    return null;
  })();
  /**
   * 自定义构造热工计算：客户给的是「芯材 λ=0.0025、修正 1.3、浆料 0.80、厚度 16」这类参数，
   * 不是选型条件。以前这类句子会被当成选型继续走流程，只回「某市 · 几套体系 · 几个档位」。
   * 按《VICP 热工计算表格公式》口径算：R=h/(λ·a)，R0=0.11+ΣR+0.04，K=1/R0。
   */
  {
    const customLayers = parseCustomLayers(message);
    if (customLayers.some(layer => layer.lambda != null)) {
      const customCurrent = await getSelectionTask(ctx).catch(() => null);
      if (customCurrent) {
        const result = calculateCustomConstruction({ layers: customLayers });
        return {
          dto: customCurrent,
          hold: result.missing.length
            ? [`按热工计算表格口径（R=h/(λ·a)）已经能算。`, missingHint(result.missing),
              "",
              "已识别：" + customLayers.map(layer => `${layer.name} λ=${layer.lambda ?? "—"} 修正=${layer.correction ?? "—"}${layer.thicknessMm != null ? ` 厚=${layer.thicknessMm}mm` : ""}`).join("；")
            ].join("\n")
            : formatCustomResult(result),
          blockedFormal: true,
          applied: false
        };
      }
    }
  }
  message = expandBusinessAliases(message);
  const explicitK = parseExplicitTargetK(message);
  const explicitMode = parseExplicitCalculationMode(message);
  /**
   * 厚度约束必须参与「这句话有没有推进条件」的判断。
   * 客户 2026-11-26 连说三遍「保温层厚度要大于80mm」，因为这里不认厚度，
   * 每一轮都直接早退、返回上一轮的追问，看起来像完全没听见。
   */
  const explicitThickness = parseThicknessBound(message);
  /**
   * 客户主动撤销厚度要求（「厚度不用管了」）也算一次有效输入：
   * 否则这句话既解析不出约束、又没有任何增量，会在下面的早退分支被当成没听懂。
   */
  const clearsThickness = clearsThicknessBound(message);
  /** 「你们看着推荐吧」也是有效输入：客户把选系统的事交回给我们 */
  const wantsDefaultSystem = /看着推荐|你推荐|你定|随便|都行|听你的|你看着办/.test(message);
  if (!delta && !explicitK.length && !explicitMode && !explicitBuilding && !wantsDefaultSystem && !explicitThickness && !clearsThickness) {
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
  /**
   * 模型抽不到建筑类型时，用上面按字面兜底的结果补上。
   */
  const modelBuilding = delta ? resolveDeltaBuildingType(delta) : { include: false } as const;
  const building = modelBuilding.include
    ? modelBuilding
    : (explicitBuilding
      ? {
        include: true as const,
        value: explicitBuilding,
        note: explicitBuilding === "RESIDENTIAL" && /民用建筑/.test(message)
          ? "「民用建筑」先按居住建筑记录；如果是办公楼、学校这类公建，说一声我改成公共建筑"
          : null
      }
      : modelBuilding);
  const current = await getSelectionTask(ctx);
  /**
   * K 值离谱要拦一下。
   * 实测（13655538585 北京项目讨论）客户打「2.1」本意是 0.21，系统直接按 K≤2.1 算，
   * 得出「18 个档位全部达标、最薄 15mm」——这种「看起来一切正常」的错误结果比报错更危险。
   */
  const suspiciousK = explicitK.find(item => item.targetK != null && (item.targetK > 1 || item.targetK < 0.05));
  if (suspiciousK && current) {
    return {
      dto: current,
      followUp: `您说的 K ≤ ${suspiciousK.targetK} 是吗？一般外墙在 0.2~0.6 这个量级，是不是小数点位置不对？确认一下我接着算。`,
      blockedFormal: true,
      applied: false
    };
  }
  /**
   * 工业建筑要当场拦住。
   * 实测（15605538600 工业厂房设计要点）客户首句就是「工业厂房」，系统没拦，
   * 问完城市按公共建筑算完还出了报告——算错了比不算更糟。
   * 但「厂区办公楼/宿舍」这类配套用房照常按民用、公建走。
   */
  const industrialOnly = /工业建筑|厂房|车间|仓库/.test(message) && !/办公|宿舍|门卫|食堂|综合楼/.test(message);
  if (industrialOnly && current) {
    return {
      dto: current,
      followUp: "厂房、车间这类属于工业建筑，目前这套选型只覆盖民用（居住）和公共建筑。"
        + "如果这个项目里有配套的办公、宿舍或门卫房，告诉我按公共建筑还是居住建筑算，我接着往下选。",
      blockedFormal: true,
      applied: false
    };
  }
  // 先让模型增量走完既有的接地校验（比较符按原话校正），再用确定性 K 补空缺
  const modelPatch: SelectionTaskPatch = delta
    ? selectionPatchFromDelta(delta, {
        ...(region ? { regionCode: region.code, regionResolution: region.resolution } : {}),
        ...(building.include ? { buildingType: building.value } : {}),
        parts: resolveDeltaParts(delta, systems)
      })
    // 模型没抽出结构化增量时，至少把按字面认出的建筑类型写进去（「民用建筑」这类句子以前在这里被丢掉）
    : (building.include && building.value ? { buildingType: building.value as "RESIDENTIAL" | "PUBLIC" } : {});
  /**
   * K 抽到了但没带部位（「K 0.3」这种最常见写法），首轮任务里也还没有部位时，
   * mergeExplicitTargetK 会因为 partKey 为空直接跳过，客户就被反问 K。
   * 这里先用消息里说过的部位（外墙/屋面）补上。
   */
  const explicitKWithPart = explicitK.map(item => ({
    ...item,
    applicationPart: item.applicationPart
      ?? mentionedParts(message)[0]
      ?? (current && current.parts.length === 1 ? current.parts[0]!.applicationPart : null)
  }));
  const mergedParts = mergeExplicitTargetK(
    explicitKWithPart,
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
  /**
   * 客户自提的保温层厚度约束，例如「保温层厚度大于 80mm」。
   *
   * 这类句子以前被当成没有信息的话丢掉：客户在 2026-11-26 的会话里连说三遍
   * 「保温厚度要大于80mm」，系统每次都原地重复同一条 30mm 推荐，
   * 因为厚度从来不进条件，选型只按 K 走。
   *
   * 与 K 的关系：两个条件互相独立，都满足才叫达标。传热系数达标不代表厚度够。
   */
  const thicknessBound = explicitThickness;
  if (thicknessBound || clearsThickness) {
    const targetPartKey = mentionedParts(message)[0]
      ?? (current && current.parts.length === 1 ? current.parts[0]!.applicationPart : "EXTERNAL_WALL" as const);
    const existing = patch.parts?.find(item => item.applicationPart === targetPartKey);
    /**
     * 撤销时四个字段一起归零：只写 minThicknessMm=null 会留下旧的 max，
     * 合并层会当成「只改了下限」继续沿用，厚度条件等于没撤掉。
     * 同一句里既说撤销又给了新数字（「不用管厚度，按 >40 来」）时以新数字为准。
     */
    const thicknessPatch = thicknessBound
      ? {
        ...(thicknessBound.minMm != null ? { minThicknessMm: thicknessBound.minMm, minThicknessExclusive: thicknessBound.minExclusive } : {}),
        ...(thicknessBound.maxMm != null ? { maxThicknessMm: thicknessBound.maxMm, maxThicknessExclusive: thicknessBound.maxExclusive } : {})
      }
      : { minThicknessMm: null, minThicknessExclusive: false, maxThicknessMm: null, maxThicknessExclusive: false };
    if (existing) Object.assign(existing, thicknessPatch);
    else patch.parts = [...(patch.parts ?? []), { applicationPart: targetPartKey, ...thicknessPatch }];
  }
  /**
   * 模型看到「VICP薄抹灰外保温系统」这种**族名**，常把同族型号一起写进 systemScope
   * （I 型和 II 型各一套），客户明明只点了一个。
   * 只要客户没点名型号、也没有并列意图（"都看看""和""、"），就按默认型号收敛成一套；
   * 型号由 I 型优先规则决定，和会话里其它入口保持一致。
   */
  {
    const family = matchFamilyByText(message);
    const multipleIntent = /都|全部|所有|都要|都看|各自|对比|和|与|、/.test(message);
    if (family && !multipleIntent && (patch.parts?.length ?? 0) > 0) {
      const specClass = explicitSpecClassIn(message);
      const resolved = resolveFamilyChoice(family, systems, specClass);
      const scope: Array<{ id: string, name: string }> = specClass
        ? (resolved.chosen ? [resolved.chosen] : [])
        : pickRecommendedSystemsInFamily(family.key, systems);
      if (scope.length) {
        patch.parts = (patch.parts ?? []).map(part => ({
          ...part,
          systemScope: scope.map(item => item.id),
          systemScopeNames: scope.map(item => item.name)
        }));
      }
    }
  }
  const hasChange = patch.regionCode !== undefined || patch.regionResolution !== undefined
    || patch.buildingType !== undefined || patch.comparisonRequested !== undefined || (patch.parts?.length ?? 0) > 0;
  const dto = hasChange
    ? await applySelectionTaskPatch(ctx, patch, current?.revision ?? 1)
    : current ?? await applySelectionTaskPatch(ctx, {}, 1);
  const followUp = [region?.note, "note" in building ? building.note : null, dto.progress.nextAsk?.text].filter(Boolean).join("。");
  /**
   * 真改城市时要有提示：客户把济南改成青岛，如果系统只字不提，
   * 客户不知道改没改、也不知道之前的推荐还算不算数。
   * 类型里早就有 regionChanged 字段，但一直没人赋值，ai-generation 那边只好写死 false。
   */
  const beforeRegion = current as { regionCode?: string | null, regionName?: string | null } | null;
  const afterRegion = dto as unknown as { regionCode?: string | null, regionName?: string | null };
  const regionChanged = beforeRegion?.regionCode && afterRegion.regionCode
    && beforeRegion.regionCode !== afterRegion.regionCode
    ? { from: beforeRegion.regionName ?? beforeRegion.regionCode, to: afterRegion.regionName ?? afterRegion.regionCode }
    : null;
  return {
    dto,
    followUp,
    regionChanged,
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
  /**
   * 首轮一句话给齐、模型又没吐 parts 时，merged 是空的。
   * 这时按客户说过的部位把 K 直接建进去，否则 K 被丢掉、系统反问「传热系数要求是多少」。
   */
  if (!merged.length && explicit.length) {
    const firstPart = explicit[0]!.applicationPart
      ?? (existingParts.length === 1 ? existingParts[0]!.applicationPart : "EXTERNAL_WALL" as const);
    merged.push({
      applicationPart: firstPart,
      targetK: explicit[0]!.targetK,
      targetKComparator: explicit[0]!.comparator,
      targetKSource: "USER_INPUT"
    });
  }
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
    /**
     * 首轮一句话给齐时，任务里还一条部位都没有（existingParts 为空），
     * 以前这里直接 continue，K 就被丢掉了，系统反过来问「传热系数要求是多少」。
     * 客户自己说了部位（「外墙K 0.3」）就按他说的建一条，不算凭空造。
     */
    const hasExisting = existingParts.some(part => part.applicationPart === partKey);
    if (!hasExisting && existingParts.length > 0) continue;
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
  /**
   * 「民用建筑」是行业口语，多数情况指住宅。
   * 以前把它当成歧义词要求客户再选一次，客户说了三遍还在问同一句，
   * 会话直接卡死（实测 15605538600 的「北京项目讨论」整场没走出去）。
   * 现在先按居住建筑记下，并在回话里说明可以改。
   */
  if (found.reason === "PARENT_CATEGORY") {
    return {
      include: true as const,
      value: "RESIDENTIAL" as const,
      note: "「民用建筑」先按居住建筑记录；如果是办公楼、学校这类公建，说一声我改成公共建筑"
    };
  }
  const note = found.reason === "OUT_OF_SCOPE" ? "第一版只做居住建筑和公共建筑" : null;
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

/**
 * 从上一轮助手的清单里取出「序号 → 体系名」。
 *
 * 旧实现用一条正则在一整段文本里找「1. X、2. Y…」，末尾那句
 * 「说名称或序号都行，想全看就说「都要」」紧跟最后一项，
 * 导致**最后一项永远匹配不上**：客户看着 8 项说「第七个和第八个」，
 * 第 8 项其实不在解析结果里，只剩第 7 项，于是选出来的系统完全不对。
 *
 * 现在按行解析（清单本来就是一行一项），并保留序号占位，
 * 中间缺号时数组里是空串，不会让后面的序号整体前移。
 */
export function systemNamesInList(assistantText: string): string[] {
  const byNumber = new Map<number, string>();
  /**
   * 先按行切，再把「1. A、2. B」这种同一行写多项的按序号位置再切一刀，
   * 否则整行会被当成第 1 项的名字。
   * 分割点要求「序号 + 点号 + 非数字」——像「厚度 1.5mm」这种小数不会被切开。
   */
  const segments = String(assistantText ?? "")
    .split(/\r?\n/)
    .flatMap(line => line.split(/(?=(?:^|[\s、，,;；])\s*\d{1,2}\s*[.、)]\s*[^\d\s])/u));
  for (const segment of segments) {
    const match = /^\s*[、，,;；]?\s*(\d{1,2})\s*[.、)]\s*(.+?)\s*$/u.exec(segment);
    if (!match) continue;
    const name = match[2]!.replace(/[、，,。；;：:]+$/u, "").trim();
    if (name.length >= 2) byNumber.set(Number(match[1]), name);
  }
  if (!byNumber.size) return [];
  const size = Math.max(...byNumber.keys());
  return Array.from({ length: size }, (_, index) => byNumber.get(index + 1) ?? "");
}

/**
 * 客户按清单报的序号 → 体系。
 *
 * 以前用 `名字.includes(体系名)` 兜底，会连「基础型号」一起选上：
 * 「超低能耗用Y型…」包含「Y型…」，客户只选了超低能耗那两套，
 * 结果普通 Y 型也被拉进来，推荐表给的是错的系统。
 * 现在先严格同名（全角/半角、VIPC 错字归一），一条都没对上才退到包含。
 */
export function matchSystemsByPickedNames<T extends { name: string }>(picked: readonly string[], systems: readonly T[]): T[] {
  const normalize = (value: string) => String(value ?? "")
    .normalize("NFKC")
    .replace(/VIPC/gi, "VICP")
    .replace(/\s+/g, "")
    .toUpperCase();
  const wanted = [...new Set(picked.map(name => normalize(name)).filter(Boolean))];
  if (!wanted.length) return [];
  const exact = systems.filter(item => wanted.includes(normalize(item.name)));
  if (exact.length) return exact;
  return systems.filter(item => {
    const name = normalize(item.name);
    return wanted.some(target => target.includes(name) || name.includes(target));
  });
}

function mentionedParts(message: string) {
  // 先归一化同义说法（屋檐/外墙面/屋mian），再判断部位
  const text = normalizeDomainText(message);
  const parts: Array<"EXTERNAL_WALL" | "ROOF"> = [];
  /**
   * 「墙面」漏在词表外，导致客户答了部位还被重复追问同一个问题
   * （实测 13195539712 甘肃建筑设计：「兰州」问部位 → 客户答「墙面」→ 又问一次部位）。
   */
  if (/外墙|墙体|墙面|墙身|外墙面|外墙身/.test(text)) parts.push("EXTERNAL_WALL");
  if (/屋面|屋顶|楼顶|平屋顶/.test(text)) parts.push("ROOF");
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
  /** 本轮真的把城市从 A 改成了 B（首轮填城市不算） */
  regionChanged?: { from: string, to: string } | null;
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
/**
 * 客户业务术语（当面确认过，2026-11-20 补记）：
 *   AA 板 = 外模板保温系统里的 Y 型 / G 型
 *   AB 板 = 外模板保温系统里的 CB 型
 * 不映射的话「AB 板」会被模糊匹配到 CB 型、「AA 板」被直接忽略。
 */
/**
 * 意图判断前把屋面形式词剥掉（平屋面/坡屋面/正置/倒置）。
 * 模型看到「屋面做平屋面（正置）」容易判偏，剥成「屋面做」就能正常落到屋面选型；
 * 形式本身通过 schemeNameIncludes 走构造名匹配，不丢信息。
 */
export function stripRoofFormWords(text: string): string {
  return String(text ?? "")
    .replace(/[（(]?(?:平屋面|坡屋面)[)）]?/g, "")
    .replace(/[（(]?(?:正置|倒置)[)）]?/g, "")
    .replace(/[，,]{2,}/g, "，")
    .replace(/\s{2,}/g, " ");
}

export function expandBusinessAliases(text: string): string {
  return String(text ?? "")
    // AA 板目前按 Y 型 + G 型都算（客户 2026-11-20 确认「先都算，后期可改」）
    .replace(/AA\s*板/gi, "Y型VICP复合外模板保温系统")
    .replace(/AB\s*板/gi, "CB型VICP复合外模板保温系统")
    /**
     * 注意：「VICP复合保温板外墙」是库里的**独立体系**（VICP-SHEET，构造 VICP-LAYERED/OVERALL），
     * 不能映射到「复合保温板外贴热固复合聚苯板薄抹灰外保温系统」——
     * 那是另外三套体系，客户明确说「没有这个系统」。映射了就会报「没有符合口径的档位」。
     */;
}

/** 系统名/族名关键词：用来判断这句话（或历史里）有没有明确点过系统 */
const SYSTEM_WORD_RE = /VICP|薄抹灰|外模板|装饰板|加气|夹芯|夹心|屋面|现浇混凝土|结构一体化|大模内置|免拆模板|外贴热固|AA板|AB板|预制|复合保温板|超低能耗/i;
const SCHEME_CODE_RE = /(?:外墙|屋面)?(?:[A-Ea-e]\d-\d|(?:[ⅠⅡⅢI]|III|II|1|2|3)-?[PSps][12])/;

export function messageMentionsAnySystem(text: string): boolean {
  const raw = String(text ?? "");
  return SYSTEM_WORD_RE.test(raw) || Boolean(matchFamilyByText(raw)) || SCHEME_CODE_RE.test(raw);
}

/**
 * 客户在这次会话里**是否曾经明确说过系统**（不含本轮）。
 *
 * 系统的选择是跨轮生效的：客户点卡片说了「VICP复合外模板保温系统」，
 * 下一句只答「0.3」，如果只看这一句就断定「客户没提系统」而去清空，
 * 就会回到「请选系统」——然后客户再选、再问 K、再清，形成死循环。
 * 实测会话 8fb0313f 就是这么转的。
 */
export async function customerPreviouslyNamedSystem(ctx: SelectionTaskContext, currentMessage: string): Promise<boolean> {
  try {
    const rows = await ctx.app.db.select({ content: aiMessages.content }).from(aiMessages)
      .where(and(eq(aiMessages.conversationId, ctx.conversation.id), eq(aiMessages.role, "USER")))
      .orderBy(desc(aiMessages.createdAt)).limit(10);
    const text = String(currentMessage ?? "").trim();
    return rows.some(row => {
      const content = String(row.content ?? "").trim();
      if (content === text) return false;
      return messageMentionsAnySystem(content);
    });
  } catch { return false; }
}

export async function absorbCustomerSelection(ctx: SelectionTaskContext, message: string): Promise<AbsorbSelectionResult | null> {
  /**
   * 问「执行哪个标准」「限值是多少」这类合规问题不走选型吸收：
   * 它们只需要地区 + 建筑类型去查限值，一旦被当成选型，就会被追问「要做哪套系统」，
   * 客户其实想先知道标准要求，并不是在选方案。
   */
  if (isThermalComplianceIntent(message)) return null;
  /**
   * 身份/能力问题不进选型。下面那道「像不像选型」的门槛只在没有历史任务时生效，
   * 一旦会话里挂着没做完的选型，问「介绍下自己」也会被当成在补条件，
   * 最后回一句「还缺城市」，客户等于没被回答。
   */
  if (isIdentityOrCapabilityQuestion(message)) return null;
  /**
   * 「和岩棉板对比一下」这类不是在选系统，是要求做传统材料对比。
   * 以前会把它丢进系统名匹配，回一句「没有找到『和岩棉板对比一下』对应的系统方案」，
   * 客户明明点了对比、却被当成报错了系统名。这里直接放行，交给对比流程处理。
   */
  /**
   * 说法要放宽：实测客户说过「对比」「和岩棉板比一下」两种，
   * 前者不带材料词、后者说的是「比一下」而不是「对比」，两种都被当成系统名去匹配了。
   */
  const bareComparison = /^(对比|比较|对比一下|比较一下|比一下|比一比|材料对比|做个对比|做材料对比|加入材料对比)\s*[。！!]?$/.test(message.trim());
  const wantsMaterialComparison = (bareComparison
    || (/对比|比较|比一下|比一比/.test(message)
      && /岩棉|岩棉板|热固|石墨|GEPS|XPS|EPS|挤塑|聚苯|聚氨酯|传统材料|传统保温|保温材料|材料/.test(message)))
    /**
     * 只在「这句话纯粹是在要对比」时放行。
     * 「当量，顺便和岩棉板对比一下」这种夹带了口径的句子必须照常吸收，
     * 否则口径丢了、推荐也不出了，客户点开发现什么都没有。
     */
    && !/当量|分层|K\s*值|传热系数|厚度|外墙|屋面|部位/.test(message)
    && !matchFamilyByText(message);
  if (wantsMaterialComparison) { console.log("[ABS_R1] materialCompare"); return null; }
  const looksLikeProductIntro = /基础性能|基本性能|性能介绍|产品介绍|介绍一下|讲讲|有哪些特点|什么特点|什么材质|是什么材料/.test(message)
    && !/选型|推荐方案|计算|算一下|当量|分层|传热系数|[Kk]\s*值|厚度|外墙|屋面|对比|报告/.test(message);
  const looksLikeSelection = (text => /外墙|屋面|传热|要做保温|做保温|当量|分层|保温|方案|项目/.test(text))(normalizeDomainText(message));
  const existing = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id).catch(() => null);
  if (!existing && looksLikeProductIntro) return null;
  const published = await ctx.app.db.select({
    code: regions.code, name: regions.name, shortName: regions.shortName, provinceName: regions.provinceName,
    aliases: regions.aliases, climateZoneCode: regions.climateZoneCode, nationalCode: regions.nationalCode,
    lifecycle: regions.lifecycle, supersededByCode: regions.supersededByCode
  }).from(regions).where(eq(regions.status, "PUBLISHED"));
  const systems = await ctx.app.db.select({ id: insulationSystems.id, name: insulationSystems.name })
    .from(insulationSystems).where(eq(insulationSystems.status, "PUBLISHED"));
  /** 客户原样打出体系名时命中的结果，留到最后统一覆盖，避免被中间的分支改掉 */
  let fullNameHitList: Array<{ id: string, name: string }> = [];
  const city = cityInMessage(normalizeDomainText(message), published);
  const building = resolveBuildingType(message);
  /**
   * 客户点选项卡时发回来的就是系统名（「VICP屋面保温系统」）。
   * 里面带「屋面」两个字，不能当成"他要做屋面"再建一个部位——
   * 否则给外墙项目点屋面系统，会凭空多出一个屋面部位，然后继续追问外墙用哪套。
   * 只有整句就是这个系统名时才屏蔽部位识别；「外墙做复合外模板」这种照常识别。
   */
  const familyHitForPart = matchFamilyByText(message);
  const messageIsOnlyFamilyLabel = Boolean(familyHitForPart
    && message.replace(familyHitForPart.label, "").replace(/[\s，,。.、!！?？]/g, "").length === 0);
  /**
   * 卡片多选提交的是「系统A、系统B、系统C」。其中可能混着屋面系统
   * （卡片不按部位筛选，客户可能顺手勾上），一句里出现「屋面」两个字，
   * 就会被当成「他要做屋面」，把外墙的系统全体写进屋面部位。
   * 只要每一段都是系统名/族名，就认为这句话在报系统，不动部位。
   */
  const segmentForPart = message.split(/[、,，;；]|和|与/).map(segment => segment.trim()).filter(Boolean);
  const allSegmentsAreSystems = segmentForPart.length > 0
    && segmentForPart.every(segment => Boolean(matchFamilyByText(segment)) || matchPublishedSystems(segment, systems).length > 0);
  const messageIsOnlySystemNames = messageIsOnlyFamilyLabel || (segmentForPart.length > 1 && allSegmentsAreSystems);
  const partCodes = messageIsOnlySystemNames ? [] : mentionedParts(message);
  /**
   * 门槛要放在解析之后：客户第一句常常只给一项（「武汉」「住宅」），
   * 先按关键词拦一道会把纯地名、纯类型直接丢掉，之后就永远卡在「还缺城市」。
   */
  if (!existing && !looksLikeSelection && !city && building.status !== "RESOLVED" && partCodes.length === 0) { console.log("[ABS_R2] gate existing=%s selection=%s city=%s parts=%d", Boolean(existing), looksLikeSelection, Boolean(city), partCodes.length); return null; }
  let current = existing ? selectionTaskDto(existing.task, existing.parts) : await startSelectionTask(ctx);
  /**
   * 客户对上一句提议的确认（「可以」「好的」「行」）。
   *
   * 2026-11-29 实测：系统问「想让我按「厚度优先」重选一套吗？」，客户答「可以」，
   * 系统把同样的条件又查了一遍、回了同样一段话、再问同样一句——
   * 客户会觉得这句话白说了。确认句必须落到上一句提议上。
   */
  const affirmOnly = /^(?:可以|好的|好|行|是的|是|对|嗯|要|没问题|ok|OK)[，。！!.、\s]*$/.test(String(message ?? "").trim());
  const switchToLayered = /(?:改成|改用|改按|换|用|按)\s*分层|分层(?:计算|算|出|吧)/.test(message);
  const switchToEquivalent = /(?:改成|改用|改按|换|用|按)\s*当量|当量(?:计算|算|出|吧)/.test(message);
  if ((affirmOnly || switchToLayered || switchToEquivalent) && current.parts.length > 0) {
    const lastAiText = await lastAssistantContent(ctx);
    const modeProposal = /要改按(分层计算|当量计算)并直接生成报告吗/.exec(lastAiText);
    if (modeProposal) {
      const proposedMode = modeProposal[1] === "分层计算" ? "LAYERED" : "EQUIVALENT";
      const accepted = affirmOnly
        || (proposedMode === "LAYERED" && switchToLayered)
        || (proposedMode === "EQUIVALENT" && switchToEquivalent);
      if (accepted) {
        const switched = await applySelectionTaskPatch(ctx, {
          parts: current.parts.map(part => ({
            applicationPart: part.applicationPart,
            calculationMode: proposedMode
          }))
        }, current.revision);
        return {
          acknowledged: `好，已改按${modeProposal[1]}。`,
          hold: null,
          recommendNow: false,
          dto: switched
        };
      }
    }
    if (affirmOnly && /厚度优先/.test(lastAiText)) {
      /**
       * 「厚度优先」= 保留 K 和厚度要求，把体系范围放开到全部外墙体系，让厚度条件去筛。
       *
       * 注意不能清成空 scope：查询层看到「这一部位还没选定体系」就直接跳过，
       * 客户会收到一句「想看哪类做法？」，等于把问题原样丢回去。
       * 放开到全集后，CB / Y / G / 超低能耗这些能到 90mm 以上的体系才有机会出现。
       */
      const wallSystems = await ctx.app.db.select({ id: insulationSystems.id, name: insulationSystems.name })
        .from(insulationSystems)
        .where(eq(insulationSystems.status, "PUBLISHED"));
      const usable = wallSystems.filter(item => !/屋面/.test(String(item.name ?? "")));
      const cleared = await applySelectionTaskPatch(ctx, {
        parts: current.parts.map(part => ({
          applicationPart: part.applicationPart,
          systemScope: usable.map(item => item.id),
          systemScopeNames: usable.map(item => item.name)
        }))
      }, current.revision);
      return {
        acknowledged: "好，那就按厚度优先来——体系的限制先放开，专门找能满足这个厚度的做法。",
        hold: null,
        recommendNow: cleared.progress.canEnterStep4,
        dto: cleared
      };
    }
  }
  /**
   * 客户这一轮没提任何系统时，把库里被自动填上的体系清掉。
   *
   * 以前只清 patch 是没用的：模型给的 selectionDelta 在 `applySelectionDeltaTurn`
   * （更早执行）就已经按默认值把 systemScope 写库了，这里拿到的 current 已经是填好的。
   * 实测「芜湖 民用 外墙 k0.5 当量」直接出了 17 个档位，客户连系统都没挑。
   * 客户明确要求「系统是必须要选的」——清空后进度会回到「请选系统」，前端出选择卡片。
   */
  {
    const mentionsSystem = messageMentionsAnySystem(message);
    const hasParallel = /都|全部|所有|、|和|与/.test(message);
    const wantsDefaultPick = /看着推荐|你推荐|你定|随便|都行|听你的|你看着办/.test(message);
    const hasAutoScope = current.parts.some(part => (part.systemScope?.length ?? 0) > 0);
    // 客户之前已经选过系统（点卡片或报名），这轮只是答 K/口径，绝不能清
    const chosenBefore = hasAutoScope && !mentionsSystem
      ? await customerPreviouslyNamedSystem(ctx, message)
      : false;
    if (!mentionsSystem && !chosenBefore && !hasParallel && !wantsDefaultPick && hasAutoScope) {
      current = await applySelectionTaskPatch(ctx, {
        parts: current.parts.map(part => ({
          applicationPart: part.applicationPart,
          systemScope: [] as string[],
          systemScopeNames: [] as string[]
        }))
      }, current.revision);
    }
  }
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
  const wantsReportNow = /(生成|生产|出|做|整理成|弄|给我|来)(一?份|个)?(正式|方案|设计|推荐|设计推荐|选型|热工|技术)?报告|报告(吧|发我|给我|出来)|加入报告/.test(message);
  /**
   * 多选卡片提交的是「系统A、系统B」。以前整串丢给 matchPublishedSystems，
   * 只有名字更长的那套能命中，客户勾了两套、最后只算一套。
   * 这里先按并列词拆开逐段匹配，**每段都能对上**才采用拆分结果；
   * 像「保温板和岩棉板对比」这种拆不干净的句子，仍按整串走，不会被拆坏。
   */
  const partForMatch = partCodes[0] ?? current.parts[0]?.applicationPart;
  const dedupeSystems = (list: Array<{ id: string, name: string }>) => {
    const seen = new Set<string>();
    return list.filter(item => (seen.has(item.id) ? false : (seen.add(item.id), true)));
  };
  let named: Array<{ id: string, name: string }> = [];
  if (!wantsReportNow) {
    const segments = message.split(/[、,，;；]|和|与/).map(segment => segment.trim()).filter(Boolean);
    if (segments.length > 1) {
      /**
       * 每段先按「总系统 → 默认型号」收敛成一套，再合并。
       * 不能直接把每段的 matchPublishedSystems 全部摊开：客户勾的是「薄抹灰 + 复合外模板」两套，
       * 摊开会变成两个族的十四个型号，回话就成了「14 套体系」。
       */
      const perSegment = segments.map(segment => {
        const segmentFamily = matchFamilyByText(segment);
        if (segmentFamily) {
          /**
           * 每个族都按默认口径给 I 型 + II 型。
           * 以前多族时每族只取 I 型，客户勾了三族，表格里清一色 I 型，
           * 看不到 II 型——和「默认展示一型和二型」的口径对不上。
           */
          const specClass = explicitSpecClassIn(segment);
          if (specClass) {
            const resolution = resolveFamilyChoice(segmentFamily, systems, specClass);
            return resolution.chosen ? [resolution.chosen] : [];
          }
          return pickRecommendedSystemsInFamily(segmentFamily.key, systems);
        }
        return matchPublishedSystems(segment, systems, partForMatch);
      });
      if (perSegment.every(list => list.length > 0)) named = dedupeSystems(perSegment.flat() as Array<{ id: string, name: string }>);
    }
    if (!named.length) {
      /**
       * 单段也要认族名：「要 AA 板」「Y型那套」这类说法只命中族、不是系统全名，
       * 以前直接落到 matchPublishedSystems，匹配不到就回「这个名字我还没对上现有体系」。
       */
      const familyOnly = matchFamilyByText(message);


      if (familyOnly) {
        const specClass = explicitSpecClassIn(message);
        if (specClass) {
          const resolution = resolveFamilyChoice(familyOnly, systems, specClass);
          if (resolution.chosen) named = [resolution.chosen];
        }
        else {
          named = pickRecommendedSystemsInFamily(familyOnly.key, systems);

        }
      }
    }
    /**
     * 客户把体系全名原样打出来时，直接用全名命中，不交给模型抽取。
     * 「VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统」这种长名，
     * 模型常简化成「VICP薄抹灰外保温系统」，结果匹配到 I/II 型薄抹灰，客户选的那套反而没了。
     */
    const normText = String(message).normalize("NFKC").replace(/\s+/g, "").toUpperCase();
    const stripSeries = (value: string) => value.replace(/^(I{1,3}|Ⅰ|Ⅱ|Ⅲ)型/, "");
    /**
     * 按「、」分段匹配体系名，每段只取该段里命中的最长名称。
     * 不分段直接全局包含匹配会串味：客户说「VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统」时，
     * 「VICP薄抹灰外保温系统」是它的子串，I/II 型薄抹灰会被一起捞出来，客户点的那套反而丢了。
     */
    /**
     * 先过一遍业务别名（「VICP复合保温板外墙」→ 正式全名），再做分段匹配，
     * 否则客户口语简称永远命中不到正式体系，选了三类只出两类。
     */
    const fullNameSegments = String(expandBusinessAliases(message))
      .split(/[、,，;；\/]|和|与/)
      .map(seg => seg.normalize("NFKC").replace(/\s+/g, "").toUpperCase())
      .filter(Boolean);
    const stripSeriesName = (value: string) => value.replace(/^(I{1,3}|Ⅰ|Ⅱ|Ⅲ)型/, "");
    const fullNameHits = new Map<string, { id: string, name: string }>();
    for (const segment of fullNameSegments) {
      let bestLength = 0;
      const bestGroup: Array<{ id: string, name: string }> = [];
      for (const item of systems) {
        const stripped = stripSeriesName(String(item.name ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase());
        if (stripped.length < 6 || !segment.includes(stripped)) continue;
        if (stripped.length > bestLength) {
          bestLength = stripped.length;
          bestGroup.length = 0;
          bestGroup.push(item);
        }
        else if (stripped.length === bestLength) bestGroup.push(item);
      }
      for (const item of bestGroup) fullNameHits.set(item.id, item);
    }
    console.log("[ABS_MATCH] fullNameHits=%d named=%d partCodes=%d msg=%s",
      fullNameHits.size, named.length, partCodes.length, String(message).slice(0, 36));
    if (fullNameHits.size) fullNameHitList = [...fullNameHits.values()];
    if (!named.length) named = matchPublishedSystems(message, systems, partForMatch);
    if (!named.length) {
      const aliasFamily = matchFamilyByText(message);
      if (aliasFamily) {
        const specClass = explicitSpecClassIn(message);
        if (specClass) {
          const resolved = resolveFamilyChoice(aliasFamily, systems, specClass);
          if (resolved.chosen) named = [resolved.chosen];
          else if (resolved.candidates.length) named = resolved.candidates;
        } else {
          const recommended = pickRecommendedSystemsInFamily(aliasFamily.key, systems);
          named = recommended.length ? recommended : systems.filter(s => aliasFamily.match(s.name));
        }
      }
    }
    if (!named.length) {
      const schemeCodeMatch = /(?:外墙|屋面)?([A-Ea-e]\d-\d|(?:[ⅠⅡⅢI]|III|II|1|2|3)-?[PSps][12])/.exec(message);
      if (schemeCodeMatch) {
        const suffix = (schemeCodeMatch[1] ?? "").toUpperCase();
        const candidates = [...new Set([schemeCodeMatch[0], `外墙${suffix}`, `屋面${suffix}`, suffix])];
        try {
          const matchedSchemes = await ctx.app.db.select({ systemId: constructionSchemes.systemId, schemeCode: constructionSchemes.schemeCode })
            .from(constructionSchemes)
            .where(inArray(constructionSchemes.schemeCode, candidates));
          const sysIds = new Set(matchedSchemes.map(row => row.systemId));
          const byScheme = systems.filter(s => sysIds.has(s.id));
          if (byScheme.length === 1) named = byScheme;
        } catch { /* ignore scheme lookup error */ }
      }
    }
    /**
     * 「你们看着推荐吧」「你定就行」「随便来一套」——客户把选择权交回来了。
     * 以前这种话匹配不到系统，系统会一直追问「想用哪种系统」，
     * 客户明明已经说「你推荐」，却得不到任何推荐。这里按默认口径给 I 型薄抹灰。
     */
    if (!named.length && /看着推荐|你推荐|你定|随便|都行|听你的|你看着办/.test(message)) {
      const fallback = systems.find(item => /^I型.*薄抹灰外保温系统$/.test(item.name))
        ?? systems.find(item => item.name.includes("薄抹灰"));
      if (fallback) named = [fallback];
    }
  }
  /**
   * 客户要换系统：「这个系统不对」「重新选一套」「换个系统试试」。
   * 只清掉系统范围，城市、建筑类型、部位、K、口径一律保留——
   * 客户最烦的是换个系统还要把前面说过的条件重讲一遍。
   * 清空后进度会重新停在「选系统」这一步，App 会再弹一次选项卡。
   */
  const wantsSystemSwitch = !wantsReportNow
    && current.parts.length > 0
    // 「改」也要算：客户常说「我想改下系统」，以前只认「换」，这句会被当成系统名去匹配
    && /换|改|重新选|重选|再选|不对|不合适|不要这个|还有别的|再看看别/.test(message)
    && /系统|一套|别的|其他|方案/.test(message)
    // 「换 K / 换当量 / 换材料对比 / 换厚度」不是换系统
    && !/传热系数|K\s*值|当量|分层|厚度|材料|对比|报告/i.test(message)
    // 「系统改成Ⅲ型」是点名型号，交给收窄逻辑，不能整组清空让客户重选
    && explicitSpecClassIn(message) == null;
  if (wantsSystemSwitch) {
    const cleared = await applySelectionTaskPatch(ctx, {
      parts: current.parts.map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => ({
        applicationPart: part.applicationPart,
        systemScope: [],
        systemScopeNames: []
      }))
    }, current.revision);
    return {
      acknowledged: "",
      // 下一问自己会带「K 值我记下了」，这里只说条件留着，别把 K 念两遍
      hold: `行，换一套，之前说的条件都留着。${cleared.progress.nextAsk?.text ?? ""}`,
      recommendNow: false,
      dto: cleared
    };
  }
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
  if (isSystemDifferenceQuestion(message)) { console.log("[ABS_R3] diffQuestion"); return null; }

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
  /** 是否真的按「上一轮清单序号」落库了体系；只说了「三型」不算，那是型号不是序号 */
  let ordinalPicked = false;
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
        const matched = matchSystemsByPickedNames(picked, systems);
        if (matched.length) {
          named = matched.slice(0, 8);
          ordinalPicked = true;
        }
      }
      catch { /* 序号解析失败就退回正常流程 */ }
    }
  }
  /**
   * 客户只报了**总系统**（「薄抹灰」「复合外模板」「装饰板」）时，不要把同族所有型号都选上。
   * 按默认型号收敛成一套：I 型优先 → 唯一那套 → II 型；III 型只有客户点名才给。
   */
  /**
   * 选项卡不做部位筛选（客户可以点任意一套），
   * 但「做外墙却点了屋面系统」这种明显冲突要当面说一句，不能悄悄按错的算。
   */
  let familyPartNote = "";
  /**
   * 客户把体系全名原样打出来时，不要再做「族收敛」。
   * 否则「VICP复合保温板外贴热固复合聚苯板薄抹灰外保温系统」会被当成「薄抹灰」族，
   * 收敛成 I/II 型薄抹灰，客户点的那套凭空消失。
   */
  /**
   * 族收敛照常走：客户没点名型号时，每个族只默认给 I 型 + II 型（III 型必须点名）。
   * 上一版为了修「全名被薄抹灰抢走」在这里加了跳过条件，结果 III 型被带出来，
   * 那个问题的根因其实在上面（全局包含匹配串味），分段最长匹配已经解决。
   */
  if (named.length > 1 && !ordinalPicked && !/都|全部|所有|都要|都看|各自|对比/.test(message)) {
    /**
     * 客户只说型号（「三型」「II 型」）时，族从上一次已选体系里取：
     * 「选出 III 型」指的是当前这套的 III 型，而不是全库所有 III 型。
     * 不这么兜，客户说完「三型」会被凑成两套体系（薄抹灰 III 型 + 复合保温板 III 型）。
     */
    const currentScopeName = current.parts
      .flatMap((part: { systemScopeNames?: string[] }) => part.systemScopeNames ?? [])[0];
    const family = matchFamilyByText(message)
      ?? (currentScopeName ? familyOfSystemName(currentScopeName) : null);
    if (family) {
      /**
       * 客户只点了**一个族**、也没点名型号 → 默认 I 型 + II 型各算一套。
       * 这是产品口径：页面上默认展示一型和二型，III 型、Y/G/CB、超低能耗用型号
       * 只有客户明确点名时才出现。
       */
      const specClass = explicitSpecClassIn(message);
      const multipleFamilies = /、|和|与/.test(message);
      if (!specClass && !multipleFamilies) {
        const recommended = pickRecommendedSystemsInFamily(family.key, systems);
        if (recommended.length) named = recommended;
      }
      else {
        const resolution = resolveFamilyChoice(family, systems, specClass);
        if (resolution.chosen) named = [resolution.chosen];
      }
    }
  }
  /**
   * 部位与所选系统是否冲突，要在写库前独立判断。
   * 不能挂在「同族多选收敛」里——客户点选项卡时 matchPublishedSystems 往往只命中一套，
   * 那时收敛块不执行，提示就永远不出现。
   */
  const inferredNamedParts = [...new Set(
    (named.length ? named : fullNameHitList)
      .map(item => familyOfSystemName(item.name)?.part)
      .filter((p): p is "EXTERNAL_WALL" | "ROOF" => Boolean(p))
  )];
  {
    const part = partCodes[0] ?? (inferredNamedParts.length === 1 ? inferredNamedParts[0]! : (current.parts[0]?.applicationPart ?? "EXTERNAL_WALL"));
    const partLabel = part === "ROOF" ? "屋面" : "外墙";
    const otherLabel = part === "ROOF" ? "外墙" : "屋面";
    /**
     * 客户勾的系统里可能混入另一部位的系统（外墙项目顺手勾了屋面系统）。
     * 不能把它塞进当前部位——那会让屋面/外墙的条件互相污染，
     * 顺手勾错的那套单独剔出来，当面告诉客户这次按哪个部位算。
     */
    const shouldCheckMismatch = partCodes.length > 0 || inferredNamedParts.length > 1;
    const mismatched = shouldCheckMismatch
      ? named.filter(item => {
        const family = familyOfSystemName(item.name);
        return Boolean(family && family.part !== part);
      })
      : [];
    if (mismatched.length) {
      named = named.filter(item => !mismatched.some(bad => bad.id === item.id));
      familyPartNote = `「${mismatched.map(item => item.name).join("、")}」是${otherLabel}用的系统，这次先按${partLabel}算。`
        + `要${otherLabel}也做，说一声我另起一条。`;
    }
    else {
      const familyForPartCheck = matchFamilyByText(message);
      if (familyForPartCheck && part !== familyForPartCheck.part && (named.length > 0 || ordinalPicked)) {
        familyPartNote = `你前面说的是${partLabel}，这套是${otherLabel}系统，我先按你点的这套算；不对说一声就换。`;
      }
    }
  }
  const patch: Parameters<typeof applySelectionTaskPatch>[1] = {};
  /**
   * 记录「本轮把城市从哪改到哪」。
   * ai-generation 之前拿 selectionTurn 的 dto 比，可比的是同一个新值，
   * 客户说「改成杭州」反而一声不响；第一次填城市又会被误判成「更新城市」。
   * 只有这里同时看得到改前和改后，交给上层决定要不要提示。
   */
  const regionChangeNote = city && current.regionCode && city.code !== current.regionCode
    ? { from: String((current as { regionName?: string }).regionName ?? ""), to: String(city.name ?? "") }
    : null;
  /**
   * 城市真的改了要说一句——不然客户说完「改成杭州」，回话里只提系统和 K，
   * 他不知道城市到底换没换、之前的推荐还能不能用。
   */
  const regionNote = regionChangeNote
    ? `已按${regionChangeNote.to}更新项目城市，之前的推荐已作废并重新核对。`
    : "";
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
  let multiRequested = named.length > 1 && (wantsMultipleSystems(message) || ordinalsInMessage(message).length > 1 || categoryWhole);
  const explicitSpecNow = explicitSpecClassIn(message);
  if (fullNameHitList.length && !(explicitSpecNow && named.length === 1)) {
    /**
     * 命中的体系按族收敛到 I 型 + II 型：III 型只有客户点名才出现（产品口径）。
     * 直接拿命中结果当 named 会把 III 型一起带出来。
     */
    const byFamily = new Map<string, Array<{ id: string, name: string }>>();
    for (const item of fullNameHitList) {
      const familyKey = String(item.name).replace(/^(I{1,3}|Ⅰ|Ⅱ|Ⅲ)型/, "");
      byFamily.set(familyKey, [...(byFamily.get(familyKey) ?? []), item]);
    }
    const picked: Array<{ id: string, name: string }> = [];
    for (const list of byFamily.values()) {
      const roman = (name: string) => {
        const m = String(name).match(/^(I{1,3}|Ⅰ|Ⅱ|Ⅲ)型/);
        const raw = m?.[1] ?? "";
        return raw === "I" || raw === "Ⅰ" ? 1 : raw === "II" || raw === "Ⅱ" ? 2 : raw === "III" || raw === "Ⅲ" ? 3 : 9;
      };
      const withoutThird = list.filter(item => roman(item.name) !== 3);
      picked.push(...(withoutThird.length ? withoutThird : list));
    }
    named = picked;
    /**
     * 客户用「、」并列了几套体系，意思就是「这几套都算」，不是要再选一次。
     * named 被这里覆盖后必须重算 multiRequested，否则会掉进「您说的是哪几套」的追问。
     */
    multiRequested = named.length > 1 && (wantsMultipleSystems(message) || ordinalsInMessage(message).length > 1 || categoryWhole || /、|,|和|与/.test(message));
  }
  /**
   * 结构化命中的体系名放到最后统一生效：
   * 中间有「序号解析」「族推荐」等多个分支会重新给 named 赋值，
   * 早赋值会被覆盖（之前出现过命中 9 套、最后只剩 1 套）。
   */

  /**
   * 客户第一句就报了厚度约束（「保温层厚度要大于 80mm」）时，后面的追问和多选分支都必须带上。
   * 以前只在最后的兜底分支回显，凡是命中「系统名 / 多选」的路径都会漏掉，
   * 客户会认为厚度要求被吞了。
   */
  const messageThickness = /厚度/.test(message) ? parseThicknessBound(message) : null;
  const messageThicknessCleared = !messageThickness && /厚度/.test(message) && clearsThicknessBound(message);
  /**
   * 撤销也要回显。客户说「厚度不用管了」如果系统一声不吭，
   * 他没法判断这句到底生效没有，只能再说一遍——这就是「听不懂」的观感来源。
   */
  const thicknessAck = messageThickness
    ? `保温层${describeThicknessBound(messageThickness)}，`
    : (messageThicknessCleared ? "已去掉保温层厚度要求，" : "");
  if (process.env.SEL_DEBUG) console.warn("SEL_DEBUG", JSON.stringify({ named: named.map(n => n.name), multiRequested, msg: message }));
  const smallFamilyEarly = Boolean(matchFamilyByText(message) && named.length >= 1 && named.length <= 2);
  if (partCodes.length || named.length === 1 || multiRequested || smallFamilyEarly) {
    const inferredFinalParts = [...new Set(
      named.map(item => familyOfSystemName(item.name)?.part)
        .filter((p): p is "EXTERNAL_WALL" | "ROOF" => Boolean(p))
    )];
    const effectivePartCodes = partCodes.length
      ? partCodes
      : (inferredFinalParts.length === 1 ? inferredFinalParts : []);
    const targets = effectivePartCodes.length
      ? effectivePartCodes
      : current.parts.map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => part.applicationPart);
    const chosen = targets.length ? targets : ["EXTERNAL_WALL" as const];
    const targetPartForSwitch = partCodes.length === 1
      ? partCodes[0]!
      : (partCodes.length === 0 && inferredFinalParts.length === 1 ? inferredFinalParts[0]! : null);
    if (targetPartForSwitch && !/也做|加上|再加|同时/.test(message)) {
      const staleParts = [...new Set(
        current.parts
          .map((part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => part.applicationPart)
          .filter((part: "EXTERNAL_WALL" | "ROOF") => part !== targetPartForSwitch)
      )];
      if (staleParts.length) patch.removeParts = staleParts;
    }
    /**
     * 客户说的是一类（「薄抹灰」命中 I 型/II 型/超低能耗三套）时，把这一类全部作为范围。
     * 以前这里给 null，范围被清空 → 查询按全库跑 → 零命中 → 客户只收到一句「要不要出对比」。
     */
    /**
     * 客户只说部位、没点系统时，直接按默认体系给一版，不再反问「用哪种系统」。
     *
     * 2026-11-29 H5 实测：「南京 民用项目 外墙 k0.5」「济南住宅外墙，K 0.4，当量算」
     * 这类条件已经够算的问法，全被一句「外墙这边想用哪种系统？」堵住，
     * 客户接着报 K、报口径、甚至说「出报告」，系统还在问同一句——对话彻底卡死。
     * 默认取薄抹灰 I 型 + II 型（客户口径里最通用的一族），要换系统再说一句就行。
     */
    const fallbackScope = !named.length && (current.parts ?? []).every(part => (part.systemScope?.length ?? 0) === 0)
      ? pickRecommendedSystemsInFamily("thin-plaster", systems)
      : [];
    const scope = named.length
      ? named.map(item => item.id)
      : multiRequested
        ? named.map(item => item.id)
        : fallbackScope.length
          ? fallbackScope.map(item => item.id)
          : null;
    const scopeNames = named.length || multiRequested
      ? named.filter(item => scope?.includes(item.id)).map(item => item.name)
      : fallbackScope.map(item => item.name);
    patch.parts = chosen.map((applicationPart: "EXTERNAL_WALL" | "ROOF") => ({
      applicationPart,
      ...(scope ? { systemScope: scope } : {}),
      // 名字一起存：ID 是知识库解析出的虚拟 ID，别处反查不到
      ...(scope ? { systemScopeNames: scopeNames } : {})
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
    /**
     * 多选落库后不再加「好的，I 型和 II 型各算一套」这类复述：
     * 客户刚勾完系统，再说一遍等于占屏，直接问下一项更干脆。
     */
    /**
     * 条件已经齐了（能进第 4 步）就必须真的去推荐。
     * 以前这里无条件 recommendNow:false + 只念 nextAsk，
     * 而条件齐时 nextAsk 是「要不要出对比」——客户一句话给齐了条件，却只收到这一句，看不到档位。
     */
    const ready = next.progress.canEnterStep4;
    return {
      acknowledged: `${regionNote}${thicknessAck}`,
      hold: ready ? null : `${familyPartNote}${cleanNextAsk(next.progress.nextAsk?.text)}`,
      recommendNow: ready,
      dto: next
    };
  }

  const ask = current.progress.nextAsk;
  // 首轮一句话里同时给了体系+K+口径时，部位还没建出来，这里必须兜底到默认部位，
  // 否则 K 和口径会被静默丢掉，客户反而被追问"传热系数是多少"。
  const removedParts = new Set(patch.removeParts ?? []);
  const activeCurrentParts = current.parts.filter(
    (part: { applicationPart: "EXTERNAL_WALL" | "ROOF" }) => !removedParts.has(part.applicationPart)
  );
  const fallbackPart = { applicationPart: patch.parts?.[0]?.applicationPart ?? partCodes[0] ?? "EXTERNAL_WALL" as const };
  const missingK = activeCurrentParts.find((part: { targetK: number | null }) => part.targetK == null) ?? activeCurrentParts[0] ?? fallbackPart;
  const missingMode = activeCurrentParts.find((part: { calculationMode: string | null }) => part.calculationMode == null) ?? activeCurrentParts[0] ?? fallbackPart;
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
  // 反问文案有两种：旧的「是不是传热系数」和新的「您说的是 2.1，还是 0.21？」，都要算确认语境
  const confirming = /是不是传热(?:阻|系数)|您说的是\s*\d+(?:\.\d+)?\s*，\s*还是/.test(lastAssistant);
  const confirmed = confirming && confirmsHeatTransferCoefficient(message);
  const denied = confirming && /^(不|不是|不对|不是的|不行)/.test(message.replace(/[。！!？?，,、\s]/g, ""));
  const confirmedNumber = Number(
    /您说的是\s*(\d+(?:\.\d+)?)/.exec(lastAssistant)?.[1]
    ?? /这个(\d+(?:\.\d+)?)[，,]?\s*是不是传热(?:阻|系数)/.exec(lastAssistant)?.[1]
  );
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
   * 客户在等 K 时只答一个数，超过 1 基本是小数点错位（说 2.1 其实想写 0.21）。
   * 直接按 2.1 算会得到「全部达标」的假结论，比报错更危险。
   */
  /**
   * K 值离谱时反问一次，但**必须有出口**：
   * 客户答「是的」就是确认按原值算，不能再反问一遍（实测 15255334975 的会话就这么死循环，
   * 客户说了两遍「2.1 + 是的」还是被问回来，最后自己改成 0.3 才走出去）。
   * 反问里把两个可能值都列出来，客户点一下或说「是的」都能继续。
   */
  if (waitingK && bareCoefficient != null && (bareCoefficient > 1 || bareCoefficient < 0.05) && !confirmed) {
    const partLabel = (missingK as { applicationPart?: string } | null)?.applicationPart === "ROOF" ? "屋面" : "外墙";
    const guess = bareCoefficient > 1 ? (bareCoefficient / 10).toFixed(2) : null;
    return {
      hold: guess
        ? `您说的是 ${bareCoefficient}，还是 ${guess}？常规${partLabel}在 0.2~0.6 这个量级。说「是的」我就按 ${bareCoefficient} 算。`
        : `您说的 ${bareCoefficient} 偏小，${partLabel}常规在 0.2~0.6。说「是的」我就按这个值算。`,
      recommendNow: false,
      dto: current
    };
  }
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
  /**
   * K 要能落到「本轮还没建 parts」的场景。
   * 客户一句话给齐条件（「南京住宅外墙，薄抹灰，传热系数 0.3，当量算，给我推荐」）时，
   * missingK 还是 null（任务刚建、部位记录还没生成），K 就被丢掉了，下一轮又问一遍。
   * 这里按「缺失 K 的部位 → 本轮 patch 的部位 → 句子里提到的部位」依次兜底。
   */
  const kTargetPart = missingK?.applicationPart
    ?? patch.parts?.[0]?.applicationPart
    ?? mentionedParts(message)[0]
    ?? (current.parts.length === 1 ? current.parts[0]?.applicationPart : undefined);
  if (!denied && resistance != null && kTargetPart && (namedCoefficient != null || confirmed || bareAccepted != null || Number.isFinite(changeNumber))) {
    const existingK = patch.parts?.find(item => item.applicationPart === kTargetPart)?.targetK
      ?? current.parts.find(item => item.applicationPart === kTargetPart)?.targetK;
    /**
     * 已有 K 时不能无脑覆盖（防止重复解析把旧值冲掉），
     * 但客户明确说「改成 0.3」时必须改，否则改值请求会被静默忽略。
     */
    const isChangingValue = Number.isFinite(changeNumber);
    if (existingK == null || isChangingValue) {
      mergePartPatch(patch, { applicationPart: kTargetPart, targetK: resistance, targetKComparator: "LTE", targetKSource: "USER_INPUT" });
    }
  }
  const equivalent = message.includes("当量");
  const layered = message.includes("分层");
  if (!denied && (ask?.kind === "calculationMode" || /当量|分层/.test(message)) && missingMode && equivalent !== layered) {
    mergePartPatch(patch, { applicationPart: missingMode.applicationPart, calculationMode: equivalent ? "EQUIVALENT" : "LAYERED" });
  }
  const changed = patch.regionCode !== undefined || patch.buildingType !== undefined || (patch.parts?.length ?? 0) > 0 || (patch.removeParts?.length ?? 0) > 0;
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
  /**
   * 这里只输出「部位与系统冲突」这种必须让客户看见的提示。
   * 城市 / K / 口径的确认由下一问自带的「好的，…记下了」完成，
   * 两处都写会出现「好的，传热系数 0.3记下了。好的，传热系数记下了。」
   */
  const aliasNote = named.length > 0 ? (formworkAliasNote(message) ?? "") : "";
  const ack = `${regionNote}${familyPartNote}${aliasNote}${thicknessAck}`;
  const dto = changed ? await applySelectionTaskPatch(ctx, patch, current.revision) : current;
  /**
   * 客户说的是族名（「要 AA 板」）时，族里可能刚好两套（Y型 + G型）——
   * 这种小族不该再反问「您说的是这几套里的哪些」，那等于把话说回去了。
   * 三套以上的大族仍然要问清楚。
   */
  const familyHitNow = matchFamilyByText(message);
  const smallFamilyHit = Boolean(familyHitNow && named.length <= 2);
  if (named.length > 1 && !multiRequested && !smallFamilyHit) {
    const all = [...new Set(named.map(item => item.name))];
    return {
      acknowledged: ack,
      hold: `您说的是这几套里的哪些？\n\n${formatChoiceList(all)}`,
      recommendNow: false,
      dto
    };
  }
  if (dto.progress.canEnterStep4) {
    /**
     * 部位与所选系统不一致时，提示必须真的说出来。
     * 这条走 hold=null 的路径，acknowledged 不会显示，所以提示要并进 hold。
     */
    if (familyPartNote) {
      /**
       * 条件已经齐了（能进第 4 步）时，体系与部位不符只该「提一句」，
       * 不能因此不推荐——否则客户给齐条件却只收到一句「要不要出对比」。
       */
      return {
        acknowledged: familyPartNote,
        hold: null,
        recommendNow: true,
        dto
      };
    }
    return { acknowledged: ack, hold: null, recommendNow: equivalent !== layered || dto.parts.every((part: { calculationMode: string | null }) => part.calculationMode != null), dto };
  }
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
  /**
   * 「大概 0.3 的标准」「0.25 的要求」已经点明了这是指标值，不该再反问「是不是传热系数」。
   * 以前这类说法在体系还没选时会被反问问住，客户觉得系统没听懂（实测合肥那个会话就是）。
   */
  const explicitKContext = /(\d+(?:\.\d+)?)\s*(?:的)?\s*(?:标准|规范|要求|限值|控制值|指标)/.test(message);
  if (bareCoefficient != null && namedCoefficient == null && !equivalent && !layered && !askedKLastTurn && !waitingForK && !explicitKContext)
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
    // 「保温层厚度要大于80mm」也是一条真实条件：以前这类句子不算推进，
    // 客户连说三遍都被当成废话，回答原地重复。
    || parseThicknessBound(message) != null
    || parseExplicitTargetK(message).length > 0 || equivalent || layered || partCodes.length > 0;
  const hasExistingSystem = dto.parts.some((p: { systemScope?: string[] }) => (p.systemScope?.length ?? 0) > 0);
  const explicitUnknownSystem = message.match(/[\u4e00-\u9fa5A-Za-z0-9]{2,18}(?:外保温系统|保温系统|保温体系|外保温)/)?.[0] ?? null;
  const mentionsSystemWord = /系统|体系|板|[123]型|一型|二型|三型/.test(message);
  const askingSystem = named.length === 0 && (
    Boolean(explicitUnknownSystem)
    || (!hasExistingSystem && mentionsSystemWord && !/保温层?厚度/.test(message))
    || (ask?.kind === "system" && /不知道|不清楚|有哪些|有什么|哪个好|推荐/.test(message))
  );
  if (askingSystem && named.length === 0) {
    const closest = suggestClosestSystems(message, systems);
    const extraNextAsk = dto.progress.nextAsk?.text && /城市|建筑类型/.test(dto.progress.nextAsk.text)
      ? `\n\n另外，${cleanNextAsk(dto.progress.nextAsk.text)}`
      : "";
    if (closest.length) {
      return {
        acknowledged: ack,
        hold: `您说的${explicitUnknownSystem ? `「${explicitUnknownSystem}」` : "名字"}我没有精确对上，最接近的是这几套：${closest.map((item, index) => `${index + 1}. ${item.name}`).join("、")}。是其中的哪一套？${extraNextAsk}`,
        recommendNow: false,
        dto
      };
    }
    return {
      acknowledged: ack,
      hold: `您提到的${explicitUnknownSystem ? `「${explicitUnknownSystem}」` : "保温系统"}暂未收录在当前 VICP 图集体系中。目前可选的体系类别有：薄抹灰外保温、复合外模板、复合保温装饰板、复合加气混凝土板、金属面夹芯板、屋面保温、超低能耗薄抹灰。您可以选择其中一类，或直接说系统全名。${extraNextAsk}`,
      recommendNow: false,
      dto
    };
  }
  if (confirmed) return { acknowledged: ack, hold: familyPartNote
      ? cleanNextAsk(dto.progress.nextAsk?.text)
      : dto.progress.nextAsk?.text ?? "好的，传热系数记下了。接下来按当量计算，还是分层计算？", recommendNow: false, dto };
  /**
   * acknowledged 必须一起返回：这一句是「已记下什么」的唯一出口。
   * 以前这里只回 hold，客户选了系统却听不到任何确认，部位冲突的提示也一起丢了。
   */
  return {
    acknowledged: ack,
    hold: familyPartNote
      ? cleanNextAsk(dto.progress.nextAsk?.text)
      : dto.progress.nextAsk?.text ?? null,
    recommendNow: false,
    dto
  };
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
  /**
   * 「大概 0.3 的标准」「0.25 的要求」——数字后面跟标准/要求这类词，就是在说 K，
   * 以前会掉进「您说的这个 0.3，是不是传热系数？」的反问里，客户觉得系统没听懂。
   */
  const standardHit = /(\d+(?:\.\d+)?)\s*(?:的)?\s*(?:标准|规范|要求|限值|控制值|指标)/.exec(text);
  if (standardHit) {
    const value = Number(standardHit[1]);
    if (Number.isFinite(value) && value > 0 && value <= 1) return value;
  }
  // 一句话里既说了口径又给了数字（「一型VICP薄抹灰 0.3 当量」）时，
  // 不能因为出现「当量/分层」就把数字扔掉；只把型号（1型/三型/Y型）当非数字处理
  // 带指标名但没有比较词（「传热系数 2.1」）时，仍然是一个数值，走裸值判断
  if (/传热系数|传热阻/.test(text)) return parseExplicitTargetK(text).length ? null : singleCoefficient(text);
  // 「外墙 K 不超过 0.30」带了明确指标名，不属于"只给了一个数字"，不需要再确认
  if (parseExplicitTargetK(text).length) return null;
  return singleCoefficient(text);
}

function singleCoefficient(text: string) {
  /**
   * 构造编号里的数字不是数值：「外墙A1-1的热阻是多少」会被抓出 1，
   * 然后反问「您说的这个 1，是不是传热系数？」——客户问的是编号，被当成了 K。
   */
  const withoutCode = text.replace(/[A-Za-z]?\d+-\d+/g, " ");
  const numbers = [...withoutCode.matchAll(/\d+(?:\.\d+)?/g)].map(item => Number(item[0])).filter(value => value > 0 && value <= 10);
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

/** 最后一条有内容的助手消息，用于判断客户这句「可以」是在回应哪条提议 */
async function lastAssistantContent(ctx: SelectionTaskContext): Promise<string> {
  try {
    const recent = await ctx.app.db.select({ content: aiMessages.content }).from(aiMessages)
      .where(and(eq(aiMessages.conversationId, ctx.conversation.id), eq(aiMessages.role, "ASSISTANT")))
      .orderBy(desc(aiMessages.createdAt)).limit(4);
    return recent.find(item => (item.content ?? "").trim().length > 0)?.content ?? "";
  }
  catch { return ""; }
}
