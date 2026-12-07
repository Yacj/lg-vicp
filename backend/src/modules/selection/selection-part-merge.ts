/**
 * 选型任务的条件合并与失效判定（纯函数）。
 *
 * 这是「用户中途改条件」的唯一判定处：改什么、失效到哪一层、哪些要保留但复核，
 * 全部在这里用确定性规则算出来，**不交给 LLM 判断**。
 *
 * 失效粒度原则（对应甲方 01 文档第 3 节）：
 * - 改城市：气候区/标准整体重算 → 全部部位候选失效；标准带出的 K 作废，用户自输入的 K 保留但标复核；
 * - 改建筑类型：适用标准整体变 → 全部部位候选失效；城市与 K 保留但标复核；
 * - 改某部位的体系/目标 K/计算方法：只失效该部位，其他部位一个字段都不动；
 * - 改对比意图：只影响对比草稿，不动任何部位条件。
 *
 * 修订号只在**真正发生变化**时递增，重复提交同一条件不升版本（幂等）。
 */

export type SelectionBuildingType = "RESIDENTIAL" | "PUBLIC";
export type SelectionApplicationPart = "EXTERNAL_WALL" | "ROOF";
export type SelectionCalcMode = "EQUIVALENT" | "LAYERED";
export type SelectionTargetKSource = "USER_INPUT" | "STANDARD_DERIVED" | "UNVERIFIED_STANDARD";
export type SelectionPartReadiness = "INCOMPLETE" | "READY" | "NO_MATCH" | "INVALIDATED";
export type SelectionRegionResolution = "RESOLVED" | "AMBIGUOUS" | "UNVERIFIED";

export type SelectionTaskSnapshot = {
  revision: number;
  regionCode: string | null;
  regionResolution: SelectionRegionResolution | null;
  buildingType: SelectionBuildingType | null;
  comparisonRequested: boolean;
  comparisonRevision: number;
  parts: SelectionPartSnapshot[];
};

export type SelectionPartSnapshot = {
  /** 部位行 ID；新建任务时由调用方生成（通常为 uuid） */
  id: string;
  applicationPart: SelectionApplicationPart;
  systemScope: string[];
  /**
   * 系统名快照：systemScope 里是 ID，而 ID 不一定在数据库里有对应实体（知识库解析的虚拟 ID），
   * 所以写入时把名字一并存下，零命中、结果表头、报告都能直接用，不必反查。
   */
  systemScopeNames?: string[];
  targetK: number | null;
  targetKComparator: "LTE" | "LT";
  targetKSource: SelectionTargetKSource | null;
  targetKNeedsRecheck: boolean;
  /**
   * 客户自提的保温层厚度约束（mm）。与 targetK 独立：
   * 「K 达标」不代表厚度满足客户的安全余量，两个条件要同时满足。
   * 旧快照没有这四个字段，一律按「未提要求」处理。
   */
  minThicknessMm?: number | null;
  minThicknessExclusive?: boolean;
  maxThicknessMm?: number | null;
  maxThicknessExclusive?: boolean;
  calculationMode: SelectionCalcMode | null;
  readiness: SelectionPartReadiness;
};

export type SelectionPartPatch = {
  applicationPart: SelectionApplicationPart;
  systemScope?: string[];
  systemScopeNames?: string[];
  targetK?: number | null;
  targetKComparator?: "LTE" | "LT";
  targetKSource?: SelectionTargetKSource | null;
  calculationMode?: SelectionCalcMode | null;
  minThicknessMm?: number | null;
  minThicknessExclusive?: boolean;
  maxThicknessMm?: number | null;
  maxThicknessExclusive?: boolean;
};

export type SelectionTaskPatch = {
  regionCode?: string | null;
  regionResolution?: SelectionRegionResolution | null;
  buildingType?: SelectionBuildingType | null;
  comparisonRequested?: boolean;
  parts?: SelectionPartPatch[];
  removeParts?: SelectionApplicationPart[];
};

export type InvalidatedPart = {
  partId: string;
  applicationPart: SelectionApplicationPart;
  /** 机器可读原因码，供前端选择提示文案 */
  code: "REGION_CHANGED" | "BUILDING_TYPE_CHANGED" | "SYSTEM_CHANGED" | "TARGET_CHANGED" | "CALC_MODE_CHANGED";
  reason: string;
};

export type MergeOutcome = {
  next: SelectionTaskSnapshot;
  /** 是否发生了实际变更（false 时不升版本，直接返回原快照） */
  changed: boolean;
  invalidated: InvalidatedPart[];
  /** 条件仍可用但需要用户复核的部位（如改城市后保留的用户输入 K） */
  needsRecheck: Array<{ partId: string; reason: string }>;
  warnings: string[];
};

const PART_LABELS: Record<SelectionApplicationPart, string> = { EXTERNAL_WALL: "外墙", ROOF: "屋面" };

export function partLabel(part: SelectionApplicationPart) {
  return PART_LABELS[part];
}

const sameStringArray = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/**
 * 厚度上下限是否互斥（不存在任何厚度能同时满足）。
 * 两端都有值才可能冲突；端点相等时只有带严格比较（>x 且 <x）才是空集。
 */
export function thicknessBoundsConflict(
  minMm: number | null | undefined,
  minExclusive: boolean | undefined,
  maxMm: number | null | undefined,
  maxExclusive: boolean | undefined
): boolean {
  if (minMm == null || maxMm == null) return false;
  if (minMm > maxMm) return true;
  return minMm === maxMm && Boolean(minExclusive || maxExclusive);
}

/** 目标 K 必须是有限正数；≤0 或 NaN 一律视为无效输入，不静默改成默认值 */
export function isValidTargetK(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function assertValidPatch(patch: SelectionTaskPatch) {
  for (const part of patch.parts ?? []) {
    if (part.targetK !== undefined && part.targetK !== null && !isValidTargetK(part.targetK)) {
      throw new Error(`部位「${partLabel(part.applicationPart)}」的目标 K 必须是大于 0 的数值`);
    }
    if (part.systemScope && part.systemScope.length > 20) {
      throw new Error(`部位「${partLabel(part.applicationPart)}」的体系数量超出上限`);
    }
  }
}

/**
 * 应用一轮条件增量。
 * @param current 当前任务快照
 * @param patch 本轮增量（只含变化的字段）
 * @param newPartId 新增部位时用于生成 ID 的函数（便于测试注入确定性 ID）
 */
export function mergeSelectionPatch(
  current: SelectionTaskSnapshot,
  patch: SelectionTaskPatch,
  newPartId: (applicationPart: SelectionApplicationPart) => string = () => crypto.randomUUID()
): MergeOutcome {
  assertValidPatch(patch);

  const invalidated: InvalidatedPart[] = [];
  const needsRecheck: Array<{ partId: string; reason: string }> = [];
  const warnings: string[] = [];
  let changed = false;

  // ---- 任务级条件
  const regionChanged = patch.regionCode !== undefined && patch.regionCode !== current.regionCode;
  const resolutionChanged = patch.regionResolution !== undefined && patch.regionResolution !== current.regionResolution;
  const buildingTypeChanged = patch.buildingType !== undefined && patch.buildingType !== current.buildingType;

  if (regionChanged || resolutionChanged) changed = true;
  if (buildingTypeChanged) changed = true;

  // ---- 部位级条件
  const removeSet = new Set(patch.removeParts ?? []);
  let parts: SelectionPartSnapshot[] = current.parts.filter(part => !removeSet.has(part.applicationPart));
  if (removeSet.size) changed = true;
  /** 本轮新增的部位：任务级失效不能把它们算进去，否则同一轮刚录入的城市与 K 会互相抵消 */
  const addedPartIds = new Set<string>();

  for (const partPatch of patch.parts ?? []) {
    const index = parts.findIndex(part => part.applicationPart === partPatch.applicationPart);
    if (index < 0) {
      // 新增部位
      const newId = newPartId(partPatch.applicationPart);
      addedPartIds.add(newId);
      parts = [...parts, {
        id: newId,
        applicationPart: partPatch.applicationPart,
        systemScope: partPatch.systemScope ?? [],
        ...(partPatch.systemScopeNames ? { systemScopeNames: partPatch.systemScopeNames } : {}),
        targetK: partPatch.targetK ?? null,
        targetKComparator: partPatch.targetKComparator ?? "LTE",
        targetKSource: partPatch.targetKSource ?? (partPatch.targetK != null ? "USER_INPUT" : null),
        targetKNeedsRecheck: false,
        ...(partPatch.minThicknessMm != null ? { minThicknessMm: partPatch.minThicknessMm } : {}),
        ...(partPatch.minThicknessExclusive ? { minThicknessExclusive: true } : {}),
        ...(partPatch.maxThicknessMm != null ? { maxThicknessMm: partPatch.maxThicknessMm } : {}),
        ...(partPatch.maxThicknessExclusive ? { maxThicknessExclusive: true } : {}),
        calculationMode: partPatch.calculationMode ?? null,
        readiness: "INCOMPLETE"
      }];
      changed = true;
      continue;
    }

    const before = parts[index]!;
    const after: SelectionPartSnapshot = { ...before };

    if (partPatch.systemScope !== undefined && !sameStringArray(partPatch.systemScope, before.systemScope)) {
      after.systemScope = [...partPatch.systemScope];
      if (partPatch.systemScopeNames) after.systemScopeNames = [...partPatch.systemScopeNames];
      after.readiness = "INCOMPLETE";
      invalidated.push({ partId: before.id, applicationPart: before.applicationPart, code: "SYSTEM_CHANGED", reason: `${partLabel(before.applicationPart)}体系已改，需要重新筛选` });
      changed = true;
    }
    if (partPatch.calculationMode !== undefined && partPatch.calculationMode !== before.calculationMode) {
      after.calculationMode = partPatch.calculationMode;
      after.readiness = "INCOMPLETE";
      if (!invalidated.some(item => item.partId === before.id)) {
        invalidated.push({ partId: before.id, applicationPart: before.applicationPart, code: "CALC_MODE_CHANGED", reason: `${partLabel(before.applicationPart)}计算方法已改，需要重新计算` });
      }
      changed = true;
    }
    if (partPatch.targetK !== undefined && partPatch.targetK !== before.targetK) {
      after.targetK = partPatch.targetK;
      after.readiness = "INCOMPLETE";
      after.targetKNeedsRecheck = false;
      // 未显式给来源时，用户手输的 K 记为 USER_INPUT；清空 K 则来源一起清空
      after.targetKSource = partPatch.targetK == null
        ? null
        : (partPatch.targetKSource ?? "USER_INPUT");
      if (!invalidated.some(item => item.partId === before.id)) {
        invalidated.push({ partId: before.id, applicationPart: before.applicationPart, code: "TARGET_CHANGED", reason: `${partLabel(before.applicationPart)}目标 K 已改，需要重新筛选` });
      }
      changed = true;
    } else if (partPatch.targetKSource !== undefined && partPatch.targetKSource !== before.targetKSource) {
      after.targetKSource = partPatch.targetKSource;
      changed = true;
    }
    if (partPatch.targetKComparator !== undefined && partPatch.targetKComparator !== before.targetKComparator) {
      after.targetKComparator = partPatch.targetKComparator;
      after.readiness = "INCOMPLETE";
      if (!invalidated.some(item => item.partId === before.id)) {
        invalidated.push({ partId: before.id, applicationPart: before.applicationPart, code: "TARGET_CHANGED", reason: `${partLabel(before.applicationPart)}比较方式已改，需要重新筛选` });
      }
      changed = true;
    }
    /**
     * 客户自提的厚度约束。与 K 一样属于「目标条件」：
     * 改了下限就必须重筛，否则会拿旧条件下的档位继续当结论。
     */
    const thicknessTouched = partPatch.minThicknessMm !== undefined || partPatch.maxThicknessMm !== undefined
      || partPatch.minThicknessExclusive !== undefined || partPatch.maxThicknessExclusive !== undefined;
    if (thicknessTouched) {
      const hasNewMin = partPatch.minThicknessMm !== undefined;
      const hasNewMax = partPatch.maxThicknessMm !== undefined;
      let nextMin = hasNewMin ? partPatch.minThicknessMm ?? null : (before.minThicknessMm ?? null);
      let nextMax = hasNewMax ? partPatch.maxThicknessMm ?? null : (before.maxThicknessMm ?? null);
      let nextMinEx = partPatch.minThicknessExclusive !== undefined ? partPatch.minThicknessExclusive : Boolean(before.minThicknessExclusive);
      let nextMaxEx = partPatch.maxThicknessExclusive !== undefined ? partPatch.maxThicknessExclusive : Boolean(before.maxThicknessExclusive);
      /**
       * 客户改厚度要求时是在**重述**这条约束，旧的那一端必须跟着退场。
       *
       * 以前本轮没说下限就沿用旧值，于是第 1 轮「保温层厚度 >40mm」叠上第 2 轮「<30mm」，
       * 落库成 40 < 厚度 < 30 的恒空集；界面上只显示「没有符合条件的档位」，
       * 客户完全看不出是自己上一句的条件还在生效（实测会话 7e64bd45 同款路径）。
       *
       * 只在两端真的打架时才替换：分两轮分别给上下限（先「>40」，再说「≤60」）
       * 是正常的叠加，不能清掉——那会把客户刚提的下限悄悄丢掉。
       */
      if (thicknessBoundsConflict(nextMin, nextMinEx, nextMax, nextMaxEx)) {
        if (hasNewMin && !hasNewMax) {
          nextMax = null;
          nextMaxEx = false;
        } else if (hasNewMax && !hasNewMin) {
          nextMin = null;
          nextMinEx = false;
        } else if (hasNewMin && hasNewMax) {
          // 同一句话里自己给的上下限就互斥：没有可替换的旧条件，只能把矛盾如实抛给客户
          warnings.push(`${partLabel(before.applicationPart)}：保温层厚度下限 ${nextMin}mm 大于上限 ${nextMax}mm，这两个条件不可能同时满足，请确认后再筛`);
        }
      }
      const minChanged = nextMin !== (before.minThicknessMm ?? null) || nextMinEx !== Boolean(before.minThicknessExclusive);
      const maxChanged = nextMax !== (before.maxThicknessMm ?? null) || nextMaxEx !== Boolean(before.maxThicknessExclusive);
      if (minChanged || maxChanged) {
        after.minThicknessMm = nextMin;
        after.minThicknessExclusive = nextMinEx;
        after.maxThicknessMm = nextMax;
        after.maxThicknessExclusive = nextMaxEx;
        after.readiness = "INCOMPLETE";
        if (!invalidated.some(item => item.partId === before.id)) {
          invalidated.push({ partId: before.id, applicationPart: before.applicationPart, code: "TARGET_CHANGED", reason: `${partLabel(before.applicationPart)}保温层厚度要求已改，需要重新筛选` });
        }
        changed = true;
      }
    }
    parts[index] = after;
  }

  // ---- 任务级失效：城市与建筑类型会影响所有部位的适用性
  // 本轮新增的部位跳过：它们的条件本来就是按新城市/新类型给出的，不存在"旧结论要作废"
  if (regionChanged || buildingTypeChanged) {
    parts = parts.map(part => {
      if (addedPartIds.has(part.id)) return part;
      const next: SelectionPartSnapshot = { ...part, readiness: "INCOMPLETE" };
      const code = regionChanged ? "REGION_CHANGED" as const : "BUILDING_TYPE_CHANGED" as const;
      const reason = regionChanged
        ? `${partLabel(part.applicationPart)}：城市已变更，需按新城市的标准重新核对`
        : `${partLabel(part.applicationPart)}：建筑类型已变更，需按新类型重新核对`;
      if (!invalidated.some(item => item.partId === part.id && item.code === code)) {
        invalidated.push({ partId: part.id, applicationPart: part.applicationPart, code, reason });
      }
      if (regionChanged) {
        if (part.targetKSource === "STANDARD_DERIVED") {
          // 标准带出的 K 必须作废：那是旧城市的限值，留着会当成新城市的结论
          next.targetK = null;
          next.targetKSource = null;
          warnings.push(`${partLabel(part.applicationPart)}：原目标 K 来自旧城市标准，已作废，请重新确认`);
        } else if (part.targetK != null) {
          next.targetKNeedsRecheck = true;
          needsRecheck.push({ partId: part.id, reason: `${partLabel(part.applicationPart)}：用户输入的 K 已保留，但需要按新城市复核` });
        }
      } else if (part.targetK != null) {
        next.targetKNeedsRecheck = true;
        needsRecheck.push({ partId: part.id, reason: `${partLabel(part.applicationPart)}：K 值已保留，但需要按新建筑类型复核` });
      }
      return next;
    });
  }

  // ---- 对比意图：不动部位条件，只升对比修订
  const comparisonChanged = patch.comparisonRequested !== undefined && patch.comparisonRequested !== current.comparisonRequested;

  const next: SelectionTaskSnapshot = {
    revision: changed || comparisonChanged ? current.revision + 1 : current.revision,
    regionCode: patch.regionCode !== undefined ? patch.regionCode : current.regionCode,
    regionResolution: patch.regionResolution !== undefined ? patch.regionResolution : current.regionResolution,
    buildingType: patch.buildingType !== undefined ? patch.buildingType : current.buildingType,
    comparisonRequested: patch.comparisonRequested !== undefined ? patch.comparisonRequested : current.comparisonRequested,
    comparisonRevision: comparisonChanged ? current.comparisonRevision + 1 : current.comparisonRevision,
    parts
  };

  return { next, changed: changed || comparisonChanged, invalidated, needsRecheck, warnings };
}

/** 空任务：用于新会话首次进入选型 */
export function emptySelectionTask(): SelectionTaskSnapshot {
  return {
    revision: 1,
    regionCode: null,
    regionResolution: null,
    buildingType: null,
    comparisonRequested: false,
    comparisonRevision: 0,
    parts: []
  };
}
