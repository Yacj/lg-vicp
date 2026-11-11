/**
 * 候选排序与最低厚度的纯函数层。
 *
 * 甲方规则（01_功能开发Prompt 第 0.6 条）：
 *   先验证全部硬性条件（部位、体系、计算方式、有效来源、最低厚度、实际 K ≤ 目标 K），
 *   再按知识库 recommendPriority 降序，同优先级按有效厚度升序，最后用稳定 ID 做确定性排序。
 *
 * 与既有实现的兼容约定（这是 312 个既有测试的回归保护）：
 *   当参考库整体尚未配置 recommendPriority 时，本模块不参与排序，
 *   调用方继续沿用 buildCandidateSorter 的原有链（匹配类型 → 命中数 → 指标距离 → 厚度 → 集优先级 → 集版本），
 *   保证「未配置优先级」的库排序结果逐位不变。
 *   一旦任意候选带上了 recommendPriority，则优先级成为首要排序键。
 */

/** 参与推荐排序的候选最小结构；保持结构化类型，避免与各层 DTO 互相依赖。 */
export type RecommendationRankable = {
  candidateId?: string;
  /** 知识库 recommendPriority：数值越大越优先；null/undefined 表示未配置，排序置底 */
  recommendPriority?: number | null;
  thicknessMm?: number | null;
  /** 遗留参考集优先级（小值优先），仅在同优先级同厚度时兜底 */
  set?: { priority?: number | null; version?: number | null };
};

/** 未配置的优先级一律视为 null，避免 0 与 undefined 混用导致「0 分反而最优先」。 */
export function normalizedPriority(candidate: RecommendationRankable): number | null {
  const value = candidate.recommendPriority;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 是否需要启用优先级排序：只要有一条配置过，就按优先级链排序。 */
export function hasConfiguredPriority(candidates: readonly RecommendationRankable[]): boolean {
  return candidates.some(candidate => normalizedPriority(candidate) !== null);
}

/**
 * 只比较 recommendPriority 的降序（未配置置底）。
 * 两者都未配置时返回 0 —— 调用方据此继续沿用旧的候选排序链，
 * 这样「参考库还没有配置优先级」时既有候选顺序逐位不变。
 */
export function comparePriorityDescNullLast(a: RecommendationRankable, b: RecommendationRankable): number {
  const pa = normalizedPriority(a);
  const pb = normalizedPriority(b);
  if (pa === pb) return 0;
  if (pa === null) return 1;
  if (pb === null) return -1;
  return pb - pa;
}

/**
 * 优先级链排序键：
 *   1. recommendPriority 降序，未配置置底
 *   2. 厚度升序（同优先级推荐更薄）
 *   3. 遗留参考集 priority 升序（保持历史兜底语义）
 *   4. 参考集版本降序（同集取新版本）
 *   5. candidateId 升序（同一输入多次请求结果必须完全一致）
 */
export function compareByRecommendationPriority(a: RecommendationRankable, b: RecommendationRankable): number {
  const priority = comparePriorityDescNullLast(a, b);
  if (priority !== 0) return priority;
  const thickness = (a.thicknessMm ?? Number.POSITIVE_INFINITY) - (b.thicknessMm ?? Number.POSITIVE_INFINITY);
  if (thickness !== 0) return thickness;
  const setPriority = (a.set?.priority ?? 0) - (b.set?.priority ?? 0);
  if (setPriority !== 0) return setPriority;
  const setVersion = (b.set?.version ?? 0) - (a.set?.version ?? 0);
  if (setVersion !== 0) return setVersion;
  return String(a.candidateId ?? "").localeCompare(String(b.candidateId ?? ""));
}

/** 返回新数组，不修改入参；无任何优先级配置时原样返回，交由调用方沿用旧序。 */
export function sortByRecommendationPriority<T extends RecommendationRankable>(candidates: readonly T[]): T[] {
  return [...candidates].sort(compareByRecommendationPriority);
}

export type MinThicknessVerdict = "PASS" | "BELOW_MINIMUM" | "UNVERIFIED";

/**
 * 体系最低允许厚度判定（对应待确认清单 Q08）。
 * 未配置规则时返回 UNVERIFIED —— 不得当成「没有限制」，也不得凭空补一个最小厚度。
 */
export function evaluateMinThickness(
  thicknessMm: number | null | undefined,
  rule?: { minThicknessMm?: number | null } | null
): MinThicknessVerdict {
  const min = rule?.minThicknessMm;
  if (typeof min !== "number" || !Number.isFinite(min)) return "UNVERIFIED";
  if (typeof thicknessMm !== "number" || !Number.isFinite(thicknessMm)) return "UNVERIFIED";
  return thicknessMm < min ? "BELOW_MINIMUM" : "PASS";
}
