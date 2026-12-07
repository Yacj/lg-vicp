/**
 * 对比表要按「体系」出，而不是按候选档位出。
 *
 * 客户选了两套体系，查询会返回这两个体系下的多个达标档位；
 * 以前直接取第一条，表里就只剩一套，另一套被无声吞掉。
 * 这里每个体系挑一个代表档位：客户手上有选定的就用选定的，否则取最薄的，厚度相同取 K 更低的。
 */
export function groupCandidateBars<T extends {
  candidateId?: string | null;
  systemId?: string | null;
  systemName?: string | null;
  thicknessMm?: number | null;
  kValue?: number | null;
}>(candidates: ReadonlyArray<T>, selectedCandidateId?: string | null): T[] {
  const bySystem = new Map<string, T[]>();
  for (const candidate of candidates) {
    const key = String(candidate.systemId ?? candidate.systemName ?? "");
    if (!key) continue;
    bySystem.set(key, [...(bySystem.get(key) ?? []), candidate]);
  }
  return [...bySystem.values()].map((list) => {
    const selected = selectedCandidateId
      ? list.find(item => item.candidateId === selectedCandidateId)
      : undefined;
    if (selected) return selected;
    return [...list].sort((left, right) =>
      Number(left.thicknessMm ?? Number.MAX_SAFE_INTEGER) - Number(right.thicknessMm ?? Number.MAX_SAFE_INTEGER)
      || Number(left.kValue ?? Number.MAX_SAFE_INTEGER) - Number(right.kValue ?? Number.MAX_SAFE_INTEGER))[0]!;
  });
}
