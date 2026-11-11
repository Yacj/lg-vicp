import type { Database } from "../../db/client.js";
import { thermalReferenceRows, thermalReferenceSets } from "../../db/schema.js";

export interface SystemCoverageRow {
  setId: string
  /** 保温系统名称，如「Ⅲ型VICP薄抹灰外保温系统」 */
  systemName: string
  /** 分保温系统（构造）数量 */
  constructionCount: number
  /** 该体系是否有当量计算的档位数据 */
  hasEquivalent: boolean
  /** 该体系是否有分层计算的档位数据 */
  hasLayered: boolean
  equivalentRows: number
  layeredRows: number
  /** 备注：缺哪种口径，或数据为空 */
  note: string
}

/**
 * 系统口径覆盖表：让客户在对话前就知道「这套系统有没有当量/分层数据」。
 *
 * 为什么要这张表：客户报了系统、报了 K，系统却查不出档位时，
 * 甲方第一反应是「你们的系统坏了」。把覆盖情况摆出来，
 * 缺数据就是缺数据，客户能自己判断要不要换一套，而不是反复试。
 */
export async function listSystemCoverage(db: Database): Promise<SystemCoverageRow[]> {
  const sets = await db.select({
    id: thermalReferenceSets.id,
    name: thermalReferenceSets.name,
    code: thermalReferenceSets.code,
    status: thermalReferenceSets.status
  }).from(thermalReferenceSets);

  const rows = await db.select({
    setId: thermalReferenceRows.setId,
    schemeId: thermalReferenceRows.schemeId,
    calculationMode: thermalReferenceRows.calculationMode
  }).from(thermalReferenceRows);

  const bySet = new Map<string, { schemes: Set<string>, equivalent: number, layered: number }>();
  for (const row of rows) {
    const bucket = bySet.get(row.setId) ?? { schemes: new Set<string>(), equivalent: 0, layered: 0 };
    if (row.schemeId) bucket.schemes.add(row.schemeId);
    if (row.calculationMode === "EQUIVALENT") bucket.equivalent += 1;
    else if (row.calculationMode === "LAYERED") bucket.layered += 1;
    bySet.set(row.setId, bucket);
  }

  return sets
    .map((set) => {
      const bucket = bySet.get(set.id) ?? { schemes: new Set<string>(), equivalent: 0, layered: 0 };
      const hasEquivalent = bucket.equivalent > 0;
      const hasLayered = bucket.layered > 0;
      const note = hasEquivalent && hasLayered
        ? ""
        : !hasEquivalent && !hasLayered ? "暂无当量与分层数据"
          : hasEquivalent ? "只有当量数据" : "只有分层数据";
      return {
        setId: set.id,
        systemName: set.name ?? set.code ?? "未命名系统",
        constructionCount: bucket.schemes.size,
        hasEquivalent,
        hasLayered,
        equivalentRows: bucket.equivalent,
        layeredRows: bucket.layered,
        note
      };
    })
    .sort((left, right) => left.systemName.localeCompare(right.systemName, "zh"));
}
