import type { DbExecutor } from "../../db/client.js";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  constructionLayers,
  constructionSchemes,
  productSeries,
  productSpecs,
  schemeProductOptions,
  thermalReferenceRows
} from "../../db/schema.js";
import { effectiveRangeConditions } from "../construction/construction-structure.service.js";
import { listPublishedConstructionSchemes } from "../construction/construction-read.service.js";

/**
 * C 端「传热系数计算」用的只读数据：某个已发布体系下的构造、可选产品规格与参考档位。
 *
 * 为什么要这个接口：现有 /ai/thermal/calc 的计算入参是 schemeId + productSpecId + 厚度，
 * 这三个 ID 只有 B 端主数据里能看到，C 端客户拿不到，所以计算器页面先用它把下拉选项喂出来。
 * 只返回已发布且生效中的构造/规格，未审核的数据不出现在客户面前。
 */

export type ClientConstructionOption = {
  schemeId: string;
  code: string;
  name: string;
  substrateMaterial: string | null;
  substrateThickness: number | null;
  layers: Array<{ order: number; name: string; thicknessMm: number | null; layerType: string }>;
  productOptions: Array<{ productSpecId: string; label: string; minThickness: number; maxThickness: number; defaultThickness: number | null }>;
  modes: Array<"EQUIVALENT" | "LAYERED">;
  tiers: Array<{ thicknessMm: number; kValue: number; totalThermalResistance: number | null; calculationMode: "EQUIVALENT" | "LAYERED" | null }>;
};

export async function listClientSystemConstructions(db: DbExecutor, systemId: string): Promise<{ items: ClientConstructionOption[] }> {
  const schemes = await listPublishedConstructionSchemes(db, { systemId });
  if (!schemes.length) return { items: [] };
  const schemeIds = schemes.map(scheme => scheme.id);
  const now = new Date();

  const [layers, options, tiers] = await Promise.all([
    db.select().from(constructionLayers)
      .where(and(inArray(constructionLayers.schemeId, schemeIds), ...effectiveRangeConditions(constructionLayers, now)))
      .orderBy(asc(constructionLayers.layerOrder)),
    db.select().from(schemeProductOptions)
      .where(and(inArray(schemeProductOptions.schemeId, schemeIds), ...effectiveRangeConditions(schemeProductOptions, now))),
    db.select({
      schemeId: thermalReferenceRows.schemeId,
      productSpecId: thermalReferenceRows.productSpecId,
      thicknessMm: thermalReferenceRows.thicknessMm,
      kValue: thermalReferenceRows.kValue,
      totalThermalResistance: thermalReferenceRows.totalThermalResistance,
      calculationMode: thermalReferenceRows.calculationMode
    }).from(thermalReferenceRows).where(inArray(thermalReferenceRows.schemeId, schemeIds))
      .orderBy(asc(thermalReferenceRows.thicknessMm))
  ]);

  // 产品规格与系列名：客户看到的是「VICP 真空绝热板 I 型」这种能认出来的标签，不是一串 UUID
  const specIds = [...new Set(options.map(option => option.productSpecId))];
  const specs = specIds.length
    ? await db.select({ id: productSpecs.id, specCode: productSpecs.specCode, seriesId: productSpecs.seriesId, specClass: productSpecs.specClass })
      .from(productSpecs).where(and(inArray(productSpecs.id, specIds), eq(productSpecs.status, "PUBLISHED")))
    : [];
  const seriesIds = [...new Set(specs.map(spec => spec.seriesId))];
  const series = seriesIds.length
    ? await db.select({ id: productSeries.id, name: productSeries.name }).from(productSeries)
      .where(and(inArray(productSeries.id, seriesIds), eq(productSeries.status, "PUBLISHED")))
    : [];
  const seriesName = new Map(series.map(item => [item.id, item.name]));
  const specLabel = new Map(specs.map(spec => [spec.id, [seriesName.get(spec.seriesId), spec.specCode].filter(Boolean).join(" ")]));
  const publishedSpecIds = new Set(specs.map(spec => spec.id));

  const items = schemes.map((scheme) => {
    const schemeLayers = layers.filter(layer => layer.schemeId === scheme.id);
    const schemeTiers = tiers.filter(tier => tier.schemeId === scheme.id);
    const productOptions = options
      .filter(option => option.schemeId === scheme.id && publishedSpecIds.has(option.productSpecId))
      .map(option => ({
        productSpecId: option.productSpecId,
        label: specLabel.get(option.productSpecId) ?? "未命名规格",
        minThickness: Number(option.minThickness),
        maxThickness: Number(option.maxThickness),
        defaultThickness: option.defaultThickness == null ? null : Number(option.defaultThickness)
      }));
    const modes = [...new Set(schemeTiers.map(tier => tier.calculationMode).filter((mode): mode is "EQUIVALENT" | "LAYERED" => Boolean(mode)))];
    return {
      schemeId: scheme.id,
      code: scheme.schemeCode,
      name: scheme.name,
      substrateMaterial: scheme.substrateMaterial ?? null,
      substrateThickness: scheme.substrateThickness == null ? null : Number(scheme.substrateThickness),
      layers: schemeLayers.map(layer => ({
        order: layer.layerOrder,
        name: layer.layerName,
        thicknessMm: layer.thickness == null ? null : Number(layer.thickness),
        layerType: layer.layerType
      })),
      /**
       * 产品规格可能一个都没配（主数据没填），这里照样返回构造：
       * 换算走的是图集档位，不依赖产品规格；页面只在有规格时给「按规格算」的提示。
       */
      productOptions,
      modes,
      tiers: schemeTiers.map(tier => ({
        thicknessMm: Number(tier.thicknessMm),
        kValue: Number(tier.kValue),
        totalThermalResistance: tier.totalThermalResistance == null ? null : Number(tier.totalThermalResistance),
        calculationMode: tier.calculationMode ?? null
      }))
    };
  }).filter(item => item.tiers.length > 0);

  return { items };
}

/** 计算页默认选中：口径取档位里出现最多的那种，厚度取该口径下最薄档（最省料、也最容易达标）。 */
export function pickClientCalcDefaults(item: ClientConstructionOption) {
  const mode = item.modes[0] ?? null;
  const sameMode = item.tiers.filter(tier => !mode || tier.calculationMode === mode);
  const first = sameMode[0] ?? item.tiers[0];
  const option = item.productOptions[0]!;
  const thickness = first ? Math.min(Math.max(first.thicknessMm, option.minThickness), option.maxThickness)
    : (option.defaultThickness ?? option.minThickness);
  return { mode, thicknessMm: thickness, productSpecId: option.productSpecId };
}
