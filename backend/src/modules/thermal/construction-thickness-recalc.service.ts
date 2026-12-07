/**
 * 按指定厚度重算某个已发布构造的传热系数。
 *
 * 解决什么问题：客户拿到图集后常问「把 D4-1 的岩棉改到 50mm，K 变成多少」。
 * 这类档位图集里没有，以前只能回「资料里没对应上」，客户只能自己拿计算器按。
 *
 * 这里必须区分两个厚度，差一步结论就反了：
 *   芯材厚度（岩棉/聚苯板/真空绝热板）—— 参与热阻计算
 *   保温板成品厚度（芯材 + VICP 板 + 抗裂/粘结砂浆）—— 客户下单和报审用
 * 例如 Y 型 D4-1 的固定层是 28mm（VICP 板 15 + 砂浆 13）：
 *   说「岩棉 50mm」→ 板厚 78mm，K 按 50mm 岩棉算
 *   说「保温层 50mm」→ 岩棉只剩 22mm，K 按 22mm 算
 * 两者 K 差近一倍，所以宁可多问一句，不能默认。
 */
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { constructionSchemes, insulationSystems, knowledgePages, thermalReferenceRows } from "../../db/schema.js";
import { calculateCustomConstruction } from "../thermal/custom-construction-calculation.js";
import { plateThicknessFor } from "../../shared/insulation-plate.js";

/** 参与热工计算的芯板层名（图集里各家叫法不同） */
const CORE_LAYER_RE = /真空绝热板|岩棉|聚苯板|保温板|芯板|绝热板|岩棉条/i;
/** 浆料、砂浆、胶浆这些不产生有效热阻或另有归属的层 */
const MORTAR_LAYER_RE = /包覆浆料|砂浆|胶浆|粘结|抗裂|找平|界面/i;

export type ThicknessRecalcInput = {
  /** 构造编号，如 外墙D4-1 */
  code: string;
  /** 客户点名的层（「岩棉」「真空绝热板」）；为空时取该构造的芯板层 */
  layerHint?: string | null;
  /** 客户给的厚度数值（mm） */
  newThicknessMm: number;
  /**
   * 客户说的这个数是「保温板成品厚度」还是「芯材厚度」。
   * true 表示是板厚，需要先减掉固定层；false/未给表示是芯材。
   */
  asPlateTotal?: boolean;
};

export type ThicknessRecalcLayer = {
  name: string;
  thicknessMm: number | null;
  lambda: number | null;
  correction: number | null;
  resistance: number | null;
  isCore: boolean;
};

export type ThicknessRecalcResult =
  | {
    ok: true;
    code: string;
    systemName: string;
    coreLayerName: string;
    /** 实际用于计算的芯材厚度 */
    coreThicknessMm: number;
    /** 板厚 = 芯材 + 固定层 */
    plateThicknessMm: number;
    /** 固定层（VICP 板 + 砂浆等） */
    fixedLayerMm: number;
    layers: ThicknessRecalcLayer[];
    sumResistance: number;
    totalResistance: number;
    kValue: number;
    /** 图集里同构造最接近的档位，用于交叉校验 */
    nearestTier: { thicknessMm: number; kValue: number } | null;
  }
  | { ok: false; reason: "NO_CONSTRUCTION" | "NO_CORE_LAYER" | "NO_THERMAL_DATA" | "INVALID_THICKNESS"; message: string };

/**
 * 找到该构造「层最完整」的那一版。
 * 同一构造在知识库里通常有当量页和分层页两版，当量页只有 VICP 整层、没有浆料，
 * 分层页才有逐层厚度。优先取含 λ 的层最多的一版。
 */
async function loadConstructionLayers(app: FastifyInstance, code: string) {
  /**
   * 知识页里的 systemName 存的其实是构造编号（如「外墙D4-1」），
   * 拿它去查固定层映射会一个都匹配不上，板厚就变成「芯材 + 0」。
   * 真正的体系全名要从 construction_schemes → insulation_systems 取。
   */
  const [schemeRow] = await app.db.select({ systemName: insulationSystems.name })
    .from(constructionSchemes)
    .innerJoin(insulationSystems, eq(insulationSystems.id, constructionSchemes.systemId))
    .where(eq(constructionSchemes.schemeCode, code))
    .limit(1);
  const realSystemName = String(schemeRow?.systemName ?? "");

  const rows = await app.db.select({ pageLabel: knowledgePages.pageLabel, metadata: knowledgePages.metadata })
    .from(knowledgePages)
    .where(eq(knowledgePages.pageLabelVerified, true))
    .orderBy(desc(knowledgePages.createdAt))
    .limit(4000);

  let best: { systemName: string; layers: ThicknessRecalcLayer[] } | null = null;
  for (const row of rows) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const structured = (meta.confirmedStructuredData ?? meta.structuredData ?? {}) as {
      systems?: Array<{ constructionCode?: string; systemName?: string; layers?: Array<Record<string, unknown>> }>;
    };
    for (const system of structured.systems ?? []) {
      if (String(system.constructionCode ?? "").trim() !== code) continue;
      const layers = (system.layers ?? []).map(layer => ({
        name: String(layer.name ?? ""),
        thicknessMm: numOrNull(layer.thicknessMm),
        lambda: numOrNull(layer.lambda),
        correction: numOrNull(layer.alpha ?? layer.correction),
        resistance: numOrNull(layer.rValue),
        isCore: isCoreLayer(String(layer.name ?? ""))
      }));
      const usable = layers.filter(layer => layer.lambda != null && layer.thicknessMm != null).length;
      if (!best || usable > best.layers.filter(layer => layer.lambda != null && layer.thicknessMm != null).length) {
        best = { systemName: realSystemName || String(system.systemName ?? ""), layers };
      }
    }
  }
  return best;
}

export async function recalculateConstructionWithThickness(
  app: FastifyInstance,
  input: ThicknessRecalcInput
): Promise<ThicknessRecalcResult> {
  const code = String(input.code ?? "").trim();
  if (!Number.isFinite(input.newThicknessMm) || input.newThicknessMm <= 0 || input.newThicknessMm > 1000) {
    return { ok: false, reason: "INVALID_THICKNESS", message: "厚度数值不合理，应该在 1~1000mm 之间。" };
  }
  const found = await loadConstructionLayers(app, code);
  if (!found || !found.layers.length) {
    return { ok: false, reason: "NO_CONSTRUCTION", message: `图集里没有查到构造 ${code} 的分层数据。` };
  }
  const result = recalcFromLayers(found.layers, found.systemName, input);
  if (!result.ok) return result;
  /**
   * 查一下图集里本来就有没有这一档：
   * 有的话要把图集的 K 一并说出来，否则客户会以为这个厚度是我们自己编的。
   */
  const tiers = await app.db.select({
    thicknessMm: thermalReferenceRows.thicknessMm,
    kValue: thermalReferenceRows.kValue
  })
    .from(thermalReferenceRows)
    .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
    .where(and(eq(constructionSchemes.schemeCode, code), eq(thermalReferenceRows.calculationMode, "LAYERED")));
  const exact = tiers.find(row => Math.abs(Number(row.thicknessMm) - result.coreThicknessMm) <= 0.01);
  return {
    ...result,
    nearestTier: exact ? { thicknessMm: Number(exact.thicknessMm), kValue: Number(exact.kValue) } : null
  };
}

/**
 * 纯计算部分：给定构造的层数据和目标厚度，算 K 与板厚。
 * 拆出来是为了能脱离数据库直接验证——这块的错一步就是成倍的 K 偏差。
 */
export function recalcFromLayers(
  layers: readonly ThicknessRecalcLayer[],
  systemName: string,
  input: ThicknessRecalcInput
): ThicknessRecalcResult {
  const code = String(input.code ?? "").trim();
  if (!Number.isFinite(input.newThicknessMm) || input.newThicknessMm <= 0 || input.newThicknessMm > 1000) {
    return { ok: false, reason: "INVALID_THICKNESS", message: "厚度数值不合理，应该在 1~1000mm 之间。" };
  }
  const found = { systemName, layers: [...layers] };
  if (!found.layers.length) {
    return { ok: false, reason: "NO_CONSTRUCTION", message: `图集里没有查到构造 ${code} 的分层数据。` };
  }

  // 客户点名了层就按名字找，否则取该构造唯一的芯板层
  const hint = String(input.layerHint ?? "").trim();
  const cores = found.layers.filter(layer => layer.isCore && layer.lambda != null);
  const core = hint
    ? cores.find(layer => layer.name.includes(hint) || hint.includes(layer.name.replace(/[（(].*?[)）]/g, ""))) ?? cores[0]
    : cores[0];
  if (!core) {
    return {
      ok: false,
      reason: "NO_CORE_LAYER",
      message: `构造 ${code} 的层数据里没有可识别的保温芯板层，没法按新厚度重算。`
    };
  }

  const plate = plateThicknessFor(found.systemName, 0);
  const fixedLayerMm = plate.fixedMm;
  /**
   * 客户说的是「保温层 50mm」时，50 是板厚，要先扣掉固定层才是芯材；
   * 扣完不是正数说明这个板厚连固定层都盖不住，直接回明确的错。
   */
  const coreThicknessMm = input.asPlateTotal
    ? round1(input.newThicknessMm - fixedLayerMm)
    : round1(input.newThicknessMm);
  if (coreThicknessMm <= 0) {
    return {
      ok: false,
      reason: "INVALID_THICKNESS",
      message: `${input.newThicknessMm}mm 是保温板总厚，扣掉固定层 ${fixedLayerMm}mm 后芯材只剩 ${coreThicknessMm}mm，不成立。`
    };
  }

  const replaced = found.layers.map(layer => {
    // 芯材可以换厚度；浆料与 VICP 板等固定层保持图集原值不动
    const thicknessMm = layer === core ? coreThicknessMm : layer.thicknessMm;
    return { name: layer.name, lambda: layer.lambda, correction: layer.correction, thicknessMm, resistance: null };
  });
  const computed = calculateCustomConstruction({ layers: replaced });
  if (!computed.kValue || !Number.isFinite(computed.kValue)) {
    return { ok: false, reason: "NO_THERMAL_DATA", message: `构造 ${code} 的层数据缺导热系数，算不出 K。` };
  }

  return {
    ok: true,
    code,
    systemName: found.systemName,
    coreLayerName: core.name,
    coreThicknessMm,
    plateThicknessMm: round1(coreThicknessMm + fixedLayerMm),
    fixedLayerMm,
    layers: computed.layers.map((layer, index) => ({
      name: layer.name,
      thicknessMm: layer.thicknessMm ?? null,
      lambda: layer.lambda ?? null,
      correction: layer.correction ?? null,
      resistance: layer.resistance ?? null,
      isCore: found.layers[index]?.isCore ?? false
    })),
    sumResistance: computed.sumResistance,
    totalResistance: computed.totalResistance,
    kValue: computed.kValue,
    nearestTier: null
  };
}

function isCoreLayer(name: string) {
  return CORE_LAYER_RE.test(name) && !MORTAR_LAYER_RE.test(name);
}

function numOrNull(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}
