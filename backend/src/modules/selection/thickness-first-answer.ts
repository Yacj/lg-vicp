/**
 * 「厚度优先」重选：客户对「想让我按厚度优先重选一套吗？」答「可以」时执行。
 *
 * 背景（2026-11-29 实测会话 6c67a0bc）：客户条件「复合外模板 + 厚度 >80 + K≤0.3」，
 * Ⅰ/Ⅱ 型最厚只到 80mm，系统判无解并提议「按厚度优先重选」。
 * 客户答「可以」，系统却把同样的条件又查一遍、回同样的无解、再问同一句——
 * 因为这句话在澄清层被当成「想听建议」，压根没进选型。
 *
 * 这里直接按条件捞一遍：保留 K 与厚度要求，放开体系，返回能满足的体系里最薄的那档。
 */
import { and, eq, lte } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { constructionSchemes, insulationSystems, thermalReferenceRows } from "../../db/schema.js";
import { plateThicknessFor } from "../../shared/insulation-plate.js";

export type ThicknessFirstPick = {
  systemName: string;
  schemeCode: string;
  coreThicknessMm: number;
  plateThicknessMm: number;
  kValue: number;
  fixedLayerMm: number;
};

export async function pickThicknessFirstOptions(
  app: FastifyInstance,
  input: { targetK: number; minThicknessMm: number; minExclusive: boolean }
): Promise<ThicknessFirstPick[]> {
  const rows = await app.db.select({
    thicknessMm: thermalReferenceRows.thicknessMm,
    kValue: thermalReferenceRows.kValue,
    schemeCode: constructionSchemes.schemeCode,
    systemName: insulationSystems.name
  })
    .from(thermalReferenceRows)
    .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
    .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
    .where(and(
      eq(thermalReferenceRows.calculationMode, "EQUIVALENT"),
      lte(thermalReferenceRows.kValue, input.targetK),
      eq(insulationSystems.status, "PUBLISHED")
    ));

  const bySystem = new Map<string, ThicknessFirstPick>();
  for (const row of rows) {
    const systemName = String(row.systemName ?? "");
    // 屋面体系不参与外墙的厚度优先重选
    if (/屋面/.test(systemName)) continue;
    /**
     * 金属面夹芯板是厂房/彩钢板用的，放进住宅外墙的「厚度优先」清单里
     * 客户会以为可以直接用（实测它 85mm 最薄、排在第一位）。
     */
    if (/金属面/.test(systemName)) continue;
    const core = Number(row.thicknessMm);
    /**
     * 明显异常的档位直接跳过。装饰板的 C1-2/C2-2 等 6 条在导入时厚度被写成 543mm
     * （对应 K 值可反查出真实档位），算上固定层会以 553mm 出现在推荐里。
     * 图集里根本没有这么厚的保温板，客户一眼就知道是错的。
     */
    if (!Number.isFinite(core) || core <= 0 || core > 300) continue;
    const plate = plateThicknessFor(systemName, core);
    const plateMm = plate.verified ? plate.plateMm : core;
    const meetsMin = input.minExclusive ? plateMm > input.minThicknessMm : plateMm >= input.minThicknessMm;
    if (!meetsMin) continue;
    const existing = bySystem.get(systemName);
    // 同一体系只留最薄那档：客户要的是「能不能做到」，不是全表
    if (!existing || plateMm < existing.plateThicknessMm) {
      bySystem.set(systemName, {
        systemName,
        schemeCode: String(row.schemeCode ?? ""),
        coreThicknessMm: core,
        plateThicknessMm: plateMm,
        kValue: Number(row.kValue),
        fixedLayerMm: plate.verified ? plate.fixedMm : 0
      });
    }
  }
  /**
   * 普通体系排前面、超低能耗靠后：超低能耗是更贵的做法，
   * 客户原本说的是「复合外模板」，能先看到同族的常规做法比先看到超低能耗更合理。
   * 同组内仍按厚度从薄到厚。
   */
  const isSpecial = (name: string) => (/超低能耗/.test(name) ? 1 : 0);
  return [...bySystem.values()].sort((left, right) =>
    isSpecial(left.systemName) - isSpecial(right.systemName)
    || left.plateThicknessMm - right.plateThicknessMm);
}
