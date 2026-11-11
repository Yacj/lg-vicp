import type { ReferenceLookupCandidate } from "./conversation-task.js";
const rounded = (value: number) => Number(value.toFixed(4));
/** 仅比较已核验的同构造参考值，不重算热工公式，不跨基层/型号或参数口径排名。 */
export function describeReferenceAdjustment(baseline: ReferenceLookupCandidate, current: readonly ReferenceLookupCandidate[], thickness?: number) {
  const same = current.filter(candidate => candidate.sourceType !== "CALCULATED" && baseline.sourceType !== "CALCULATED"
    && candidate.schemeId === baseline.schemeId && candidate.systemId === baseline.systemId
    && candidate.substrateMaterial === baseline.substrateMaterial && candidate.substrateThickness === baseline.substrateThickness
    && candidate.specClass === baseline.specClass && candidate.thicknessMm !== baseline.thicknessMm
    && (thickness == null || candidate.thicknessMm === thickness)
    && !!candidate.schemeId && candidate.sourcePageId === baseline.sourcePageId);
  if (same.length !== 1 || !baseline.kValue || !same[0]!.kValue) return `你想看刚才${baseline.thicknessMm ?? "原"}mm那套做法${thickness != null ? `加厚到${thickness}mm后` : "调整厚度后"}的变化。目前没有找到同条件下可直接比较的有效记录，暂时不能准确给出提升幅度；原来的参数仍可以查看。`;
  const target = same[0]!, change = baseline.kValue - target.kValue!;
  return `沿用刚才的构造和基层，保温厚度从${baseline.thicknessMm}mm变为${target.thicknessMm}mm，原表传热系数K由${baseline.kValue}变为${target.kValue} W/(m²·K)，${change > 0 ? "降低" : change < 0 ? "增加" : "变化为"}${rounded(Math.abs(change))}${change > 0 ? `（约${rounded(change / baseline.kValue * 100)}%）` : ""}。这是同条件参考记录的K值变化，不等同于实际节能率。`;
}
