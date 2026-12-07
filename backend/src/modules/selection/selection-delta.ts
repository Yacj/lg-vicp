import { z } from "zod";
import type { SelectionApplicationPart, SelectionTaskPatch } from "./selection-part-merge.js";

/** 只核对原话片段是否连续出现，不判断意图。 */
function hasVerbatimEvidence(message: string, evidence: string) {
  return evidence.trim().length > 0 && message.includes(evidence);
}

/** 数值核验兼容尾零与省略前导零（如 0.30 / .3 与 0.3 等价）。 */
function hasNumericEvidence(evidence: string, target: number) {
  if (evidence.includes(String(target))) return true;
  const matches = evidence.match(/(?:\d+(?:\.\d+)?|\.\d+)/g);
  if (!matches) return false;
  return matches.some(token => {
    const parsed = Number(token);
    return Number.isFinite(parsed) && Math.abs(parsed - target) < 1e-9;
  });
}

/**
 * 语义层只允许提交本轮条件增量。
 * 体系、城市、产品的正式 ID 不在这里出现，由后端对照已发布主数据绑定。
 */
export const selectionDeltaPartSchema = z.object({
  applicationPart: z.enum(["EXTERNAL_WALL", "ROOF"]),
  systemText: z.string().trim().min(1).max(160).nullable(),
  targetK: z.number().positive().max(10).nullable(),
  comparator: z.enum(["LT", "LTE"]).nullable(),
  calculationMode: z.enum(["EQUIVALENT", "LAYERED"]).nullable(),
  evidence: z.string().min(1).max(500)
}).strict();

export const selectionDeltaSchema = z.object({
  cityText: z.string().trim().min(1).max(80).nullable(),
  buildingTypeText: z.string().trim().min(1).max(40).nullable(),
  comparisonRequested: z.boolean().nullable(),
  parts: z.array(selectionDeltaPartSchema).max(4),
  evidence: z.string().min(1).max(500)
}).strict();

export type SelectionDelta = z.infer<typeof selectionDeltaSchema>;

const PART_WORDS: Record<SelectionApplicationPart, readonly string[]> = {
  EXTERNAL_WALL: ["外墙", "墙体"],
  ROOF: ["屋面", "屋顶"]
};

/** 低于/严格小于/< 保持 LT；不超过/小于等于/≤/<= 才是 LTE。两种信号同时出现时不猜。 */
export function groundComparator(evidence: string, proposed: "LT" | "LTE" | null): "LT" | "LTE" | null {
  const strictWord = evidence.includes("低于") || evidence.includes("严格小于")
    || (evidence.includes("小于") && !evidence.includes("小于等于"));
  const strictSign = /<(?!=)/.test(evidence);
  const inclusive = evidence.includes("不超过") || evidence.includes("不大于")
    || evidence.includes("小于等于") || evidence.includes("≤") || evidence.includes("<=");
  const strict = strictWord || strictSign;
  if (strict && inclusive) return null;
  if (strict) return "LT";
  if (inclusive) return "LTE";
  return proposed ?? "LTE";
}

export function selectionDeltaIsGrounded(
  message: string,
  delta: SelectionDelta,
  options?: { implicitPart?: SelectionApplicationPart | null }
): boolean {
  if (!hasVerbatimEvidence(message, delta.evidence)) return false;
  if (delta.cityText && !hasVerbatimEvidence(message, delta.cityText)) return false;
  if (delta.buildingTypeText && !hasVerbatimEvidence(message, delta.buildingTypeText)) return false;
  if (delta.comparisonRequested === true && !delta.evidence.includes("对比") && !delta.evidence.includes("比较")) return false;
  const allowImplicitPart = Boolean(options?.implicitPart && delta.parts.length === 1);
  return delta.parts.every(part => {
    if (!hasVerbatimEvidence(message, part.evidence)) return false;
    const hasOwnPartWord = PART_WORDS[part.applicationPart].some(word => part.evidence.includes(word));
    const otherPart: SelectionApplicationPart = part.applicationPart === "EXTERNAL_WALL" ? "ROOF" : "EXTERNAL_WALL";
    const hasOtherPartWord = PART_WORDS[otherPart].some(word => part.evidence.includes(word));
    if (!hasOwnPartWord) {
      if (!(allowImplicitPart && part.applicationPart === options?.implicitPart && !hasOtherPartWord)) {
        return false;
      }
    }
    if (part.systemText && !hasVerbatimEvidence(part.evidence, part.systemText) && !hasVerbatimEvidence(message, part.systemText)) return false;
    if (part.targetK != null && !hasNumericEvidence(part.evidence, part.targetK)) return false;
    return groundComparator(part.evidence, part.comparator) !== null || part.targetK == null;
  });
}

export function selectionPatchFromDelta(
  delta: SelectionDelta,
  resolved: {
    regionCode?: string | null;
    regionResolution?: "RESOLVED" | "AMBIGUOUS" | "UNVERIFIED" | null;
    buildingType?: "RESIDENTIAL" | "PUBLIC" | null;
    parts: Array<{ applicationPart: SelectionApplicationPart; systemScope?: string[]; targetK?: number | null; targetKComparator?: "LT" | "LTE"; calculationMode?: "EQUIVALENT" | "LAYERED" | null }>;
  }
): SelectionTaskPatch {
  const patch: SelectionTaskPatch = {};
  if (resolved.regionCode !== undefined) patch.regionCode = resolved.regionCode;
  if (resolved.regionResolution !== undefined) patch.regionResolution = resolved.regionResolution;
  if (resolved.buildingType !== undefined) patch.buildingType = resolved.buildingType;
  if (delta.comparisonRequested != null) patch.comparisonRequested = delta.comparisonRequested;
  if (resolved.parts.length) patch.parts = resolved.parts.map(part => {
    const source = delta.parts.find(item => item.applicationPart === part.applicationPart);
    const comparator = source ? groundComparator(source.evidence, source.comparator) : null;
    return {
      applicationPart: part.applicationPart,
      ...(part.systemScope ? { systemScope: part.systemScope } : {}),
      ...(part.targetK !== undefined ? { targetK: part.targetK, targetKSource: part.targetK == null ? null : "USER_INPUT" as const } : {}),
      ...(comparator ? { targetKComparator: comparator } : {}),
      ...(part.calculationMode !== undefined ? { calculationMode: part.calculationMode } : {})
    };
  });
  return patch;
}
