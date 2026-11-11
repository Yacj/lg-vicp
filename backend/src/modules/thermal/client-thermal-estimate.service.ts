import type { DbExecutor } from "../../db/client.js";
import { and, asc, eq } from "drizzle-orm";
import { constructionSchemes, thermalReferenceRows } from "../../db/schema.js";

/**
 * C 端「任意厚度 → 传热系数」换算。
 *
 * 为什么不是逐层计算：逐层热工计算要求构造层（construction_layers）与产品选项（scheme_product_options）
 * 在 B 端主数据里配齐，目前库里 103 个构造只有 2 个演示构造配了产品选项，
 * 拿它做计算器等于对客户说「算不了」。而图集档位表（thermal_reference_rows）是齐的：
 * 每个构造都有若干「厚度 → K」实测/查表值。
 *
 * 所以这里用图集档位反算：
 *   1/K = R_总 = R_基准 + δ / λ_保温
 * 对同一构造的档位做线性拟合，得到 R_基准 与保温层等效 λ，再代入客户输入的厚度。
 * 这比「按厚度线性插值 K」靠谱得多——K 与厚度是双曲线关系，直接插值在两端会明显偏。
 * 结果会带上拟合样本量、等效 λ、与档位的最大偏差，并在页面上标清楚「按图集档位换算」，
 * 不冒充逐层热工计算。
 */
export type EstimateMode = "EQUIVALENT" | "LAYERED";

const round = (value: number, digits = 4) => Number(value.toFixed(digits));

/**
 * 对 (δ, 1/K) 做最小二乘：斜率 = 1/λ（每 mm），截距 = 基准（非保温层）热阻。
 * 单独抽出来是为了能直接测数学，不必为了一个公式去造数据库。
 */
export function fitTierPoints(tiers: ReadonlyArray<{ thicknessMm: number; kValue: number }>) {
  if (tiers.length < 2) return null;
  const points = tiers.filter(tier => tier.kValue > 0 && tier.thicknessMm > 0).map(tier => ({ x: tier.thicknessMm, y: 1 / tier.kValue }));
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / n;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / n;
  const variance = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  if (variance === 0) return null;
  const slope = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / variance;
  const intercept = meanY - slope * meanX;
  if (!(slope > 0) || !(intercept > 0)) return null;
  let maxError = 0;
  for (const tier of tiers) {
    const predicted = 1 / (intercept + slope * tier.thicknessMm);
    maxError = Math.max(maxError, Math.abs(predicted - tier.kValue));
  }
  return {
    /** 每 mm 的热阻增量，等于 1/(λ·1000) */
    slope,
    intercept,
    /** 保温层等效导热系数 W/(m·K) */
    lambda: 1 / (slope * 1000),
    baseResistance: intercept,
    samples: n,
    maxError
  };
}

export async function estimateThermalByTiers(
  db: DbExecutor,
  input: { schemeId: string; thicknessMm: number; calculationMode?: EstimateMode | null }
) {
  const [scheme] = await db.select({ id: constructionSchemes.id, code: constructionSchemes.schemeCode, name: constructionSchemes.name })
    .from(constructionSchemes).where(and(eq(constructionSchemes.id, input.schemeId), eq(constructionSchemes.status, "PUBLISHED"))).limit(1);
  if (!scheme) {
    return { ok: false as const, code: "SCHEME_NOT_FOUND", message: "这个构造不存在或尚未发布" };
  }

  const rows = await db.select({
    thicknessMm: thermalReferenceRows.thicknessMm,
    kValue: thermalReferenceRows.kValue,
    totalThermalResistance: thermalReferenceRows.totalThermalResistance,
    calculationMode: thermalReferenceRows.calculationMode
  }).from(thermalReferenceRows).where(eq(thermalReferenceRows.schemeId, input.schemeId))
    .orderBy(asc(thermalReferenceRows.thicknessMm));

  if (!rows.length) {
    return { ok: false as const, code: "TIERS_EMPTY", message: "这个构造还没有可用的图集档位，暂时算不了" };
  }

  // 口径：客户指定优先；没指定就取档位里条数最多的那种（同一构造两种口径的 K 差近一倍，不能混算）
  const counts = new Map<string, number>();
  for (const row of rows) {
    const mode = row.calculationMode ?? "UNSPECIFIED";
    counts.set(mode, (counts.get(mode) ?? 0) + 1);
  }
  const availableModes = [...counts.entries()].filter(([mode]) => mode !== "UNSPECIFIED").sort((a, b) => b[1] - a[1]).map(([mode]) => mode);
  const requested = input.calculationMode ?? null;
  const mode = requested ?? (availableModes[0] as EstimateMode | undefined) ?? null;
  const used = rows.filter(row => (mode ? row.calculationMode === mode : row.calculationMode == null));
  if (!used.length) {
    return { ok: false as const, code: "TIERS_EMPTY", message: "这个构造在该计算口径下没有可用档位" };
  }

  const tiers = used.map(row => ({
    thicknessMm: Number(row.thicknessMm),
    kValue: Number(row.kValue),
    totalThermalResistance: row.totalThermalResistance == null ? null : Number(row.totalThermalResistance)
  })).sort((a, b) => a.thicknessMm - b.thicknessMm);

  const thickness = Number(input.thicknessMm);
  const exact = tiers.find(tier => Math.abs(tier.thicknessMm - thickness) < 1e-6);
  if (exact) {
    return {
      ok: true as const,
      scheme,
      mode,
      availableModes,
      thicknessMm: thickness,
      kValue: exact.kValue,
      totalThermalResistance: exact.totalThermalResistance ?? round(1 / exact.kValue),
      source: "TIER_EXACT" as const,
      fit: null,
      outOfRange: thickness < tiers[0]!.thicknessMm || thickness > tiers[tiers.length - 1]!.thicknessMm,
      tiers,
      method: "该厚度正好是图集档位，直接取图集值"
    };
  }

  if (tiers.length < 2) {
    return { ok: false as const, code: "TIERS_TOO_FEW", message: "这个构造只有一个图集档位，无法换算其他厚度" };
  }

  const fit = fitTierPoints(tiers);
  if (!fit) {
    return { ok: false as const, code: "FIT_INVALID", message: "这个构造的档位数据不呈规律变化，无法可靠换算其他厚度" };
  }
  const resistance = fit.intercept + fit.slope * thickness;
  const kValue = 1 / resistance;

  return {
    ok: true as const,
    scheme,
    mode,
    availableModes,
    thicknessMm: thickness,
    kValue: round(kValue),
    totalThermalResistance: round(resistance),
    source: "TIER_FIT" as const,
    fit: {
      baseResistance: round(fit.baseResistance),
      lambda: round(fit.lambda, 5),
      samples: fit.samples,
      maxError: round(fit.maxError)
    },
    outOfRange: thickness < tiers[0]!.thicknessMm || thickness > tiers[tiers.length - 1]!.thicknessMm,
    tiers,
    method: "按图集档位拟合保温层等效导热系数后换算"
  };
}
