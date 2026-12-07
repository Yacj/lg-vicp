/**
 * 与传统保温材料的对比计算。
 *
 * 只做一件事：把「目标 K」换算成「某种材料需要多厚」。
 *
 * 公式本身是热工里最基础的那条：
 *   K = 1 / R总，R总 = R其他层 + δ / (λ·α)
 * 反解：
 *   δ = (1/K − R其他层) × λ × α
 *
 * R其他层（固定热阻）必须来自真实构造——用推荐档位的「总热阻 − 保温层热阻」得到，
 * 而不是在这里假设一道墙体。假设出来的墙体做对比，算出来的厚度不能拿去给客户看。
 *
 * 传统材料的 λ、修正系数、燃烧等级、型号级别全部来自产品管理（catalog_products），
 * 本服务不内置任何材料参数，避免出现"系统自己编的数"。
 */

export type TraditionalMaterialInput = {
  /** 同标准下相对 VICP 的厚度比值（如「7×H05」），来自客户对比表 */
  thicknessRatioVsVicp?: string;
  /** 厚度代号 H2…H6 */
  thicknessCode?: string | null;
  /** 相对 VICP H05 / H08 两档的厚度倍数（Sheet1 口径） */
  ratioH05?: { min: number; max: number };
  ratioH08?: { min: number; max: number };
  id: string;
  name: string;
  /** 型号级别（如 EPS 033 级、岩棉 150kg/m³），来自产品管理 specClass */
  level: string | null;
  /** 导热系数 W/(m·K)；RANGE 取上限、MAX 取上限值 */
  thermalConductivity: number | null;
  correctionFactor: number | null;
  /** 燃烧性能等级，如 A、B1 */
  combustionGrade: string | null;
  /** 产品管理里登记的可选厚度（mm），用于和反算厚度对照 */
  thicknessOptionsMm: number[];
};

export type ThicknessAtTarget = {
  targetK: number;
  /** 区间下限（单值时等于 thicknessMaxMm 或为 undefined） */
  thicknessMm: number | null;
  /** 区间上限：热固复合这类倍数本身是区间的材料会有值 */
  thicknessMaxMm?: number | null;
  /** 达不到该目标时的原因，前端据此显示"—"而不是 0 */
  reason: "OK" | "NO_LAMBDA" | "RESISTANCE_NOT_ENOUGH";
};

export type MaterialComparisonRow = {
  materialId: string;
  name: string;
  level: string | null;
  /** 同标准下相对 VICP 的厚度比值（如「7×H05」） */
  thicknessRatioVsVicp: string | null;
  /** 厚度代号 H2…H6 */
  thicknessCode?: string | null;
  combustionGrade: string | null;
  thermalConductivity: number | null;
  correctionFactor: number | null;
  /** 厂家可选厚度；为空表示产品管理里没登记 */
  thicknessOptionsMm: number[];
  thicknessAtTargets: ThicknessAtTarget[];
};

/**
 * 反解保温层厚度。
 *
 * @param targetK 目标传热系数（W/(m²·K)）
 * @param fixedResistance 除保温层以外的全部热阻（含内外表面换热阻与基层墙体）
 * @param lambda 导热系数
 * @param correctionFactor 修正系数（未给按 1 处理并标注）
 */
export function requiredInsulationThickness(input: {
  targetK: number;
  fixedResistance: number;
  lambda: number | null;
  correctionFactor: number | null;
}): { thicknessMm: number | null; reason: ThicknessAtTarget["reason"] } {
  const { targetK, fixedResistance, lambda, correctionFactor } = input;
  if (lambda == null || !Number.isFinite(lambda) || lambda <= 0) return { thicknessMm: null, reason: "NO_LAMBDA" };
  if (!Number.isFinite(targetK) || targetK <= 0) return { thicknessMm: null, reason: "RESISTANCE_NOT_ENOUGH" };

  const alpha = correctionFactor != null && Number.isFinite(correctionFactor) && correctionFactor > 0 ? correctionFactor : 1;
  const requiredResistance = 1 / targetK - fixedResistance;
  // 其他层已经把热阻额度用完：再厚的保温层也达不到这个 K
  if (!Number.isFinite(requiredResistance) || requiredResistance <= 0) return { thicknessMm: null, reason: "RESISTANCE_NOT_ENOUGH" };

  const thickness = requiredResistance * lambda * alpha * 1000;
  // 向上取整到 1mm：取整方向必须保守，不能算出 74.2 却显示 74 让人以为够用
  return { thicknessMm: Math.ceil(thickness), reason: "OK" };
}

/** 从真实档位反推「保温层以外的固定热阻」。数据不足时返回 null，不做假设。 */
export function fixedResistanceFromCandidate(input: {
  totalResistance: number | null;
  productResistance: number | null;
}): number | null {
  const { totalResistance, productResistance } = input;
  if (totalResistance == null || productResistance == null) return null;
  if (!Number.isFinite(totalResistance) || !Number.isFinite(productResistance)) return null;
  const fixed = totalResistance - productResistance;
  return fixed > 0 ? fixed : null;
}

/** 组装对比表的数据行：每种传统材料 × 每个目标 K。 */
/**
 * 按对比表的「厚度倍数」换算，而不是用 λ 反算。
 *
 * 客户手里的表写的是「同一节能标准下，岩棉板是 VICP 的 7 倍厚」（H05 档），
 * 这个倍数已经把两侧的修正系数（VICP 1.25、其它 1.1）折进去了。
 * 系统再自己用 λ 反算，会算出 128mm 这种和表里 105mm 对不上的数，客户第一眼就看出来。
 */
function thicknessByRatio(vicpThicknessMm: number | null | undefined, ratio: { min: number; max: number }): {
  thicknessMm: number | null;
  thicknessMaxMm?: number | null;
  reason: ThicknessAtTarget["reason"];
} {
  if (vicpThicknessMm == null || !Number.isFinite(vicpThicknessMm) || vicpThicknessMm <= 0) {
    return { thicknessMm: null, reason: "RESISTANCE_NOT_ENOUGH" };
  }
  const min = Math.ceil(vicpThicknessMm * ratio.min);
  const max = Math.ceil(vicpThicknessMm * ratio.max);
  return { thicknessMm: min, thicknessMaxMm: max > min ? max : null, reason: "OK" };
}

export function buildMaterialComparisonRows(input: {
  materials: TraditionalMaterialInput[];
  targetKs: number[];
  fixedResistance: number;
  /** VICP 在每个目标 K 下的板厚（倍数的基数） */
  vicpThicknessByTarget?: ReadonlyMap<number, number | null>;
  /** 推荐档的 λ 落在 H08 档时改用 H08 的倍数表 */
  vicpIsH08?: boolean;
}): MaterialComparisonRow[] {
  const targets = [...new Set(input.targetKs.filter(k => Number.isFinite(k) && k > 0))].sort((a, b) => b - a);
  return input.materials.map(material => {
    const ratio = (input.vicpIsH08 ? material.ratioH08 : material.ratioH05)
      ?? material.ratioH05
      ?? { min: 1, max: 1 };
    return {
      materialId: material.id,
      name: material.name,
      level: material.level,
      combustionGrade: material.combustionGrade,
      thicknessRatioVsVicp: material.thicknessRatioVsVicp ?? null,
      thicknessCode: material.thicknessCode ?? null,
      thermalConductivity: material.thermalConductivity,
      correctionFactor: material.correctionFactor,
      thicknessOptionsMm: material.thicknessOptionsMm,
      thicknessAtTargets: targets.map(targetK => {
        const vicpThickness = input.vicpThicknessByTarget?.get(targetK) ?? null;
        if (vicpThickness != null) return { targetK, ...thicknessByRatio(vicpThickness, ratio) };
        // 拿不到 VICP 板厚时退回 λ 反算，宁可给个近似值也别整列「—」
        return {
          targetK,
          ...requiredInsulationThickness({
            targetK,
            fixedResistance: input.fixedResistance,
            lambda: material.thermalConductivity,
            correctionFactor: material.correctionFactor
          })
        };
      })
    };
  });
}

/**
 * 对比用的目标 K 档位。
 *
 * 用固定的常用限值阶梯，取客户目标 K 以及比它更严格的几档——
 * 客户真正关心的是「要做到 0.30 / 0.25 / 0.20，各材料分别要多少毫米」。
 * 不用「目标减固定步长」：目标是 0.08 时会算出 0.03 这种实际不可能达到的档。
 */
const TARGET_K_LADDER = [0.45, 0.40, 0.35, 0.30, 0.25, 0.20, 0.15] as const;

export function comparisonTargetKs(targetK: number, limit = 4): number[] {
  if (!Number.isFinite(targetK) || targetK <= 0) return [];
  const stricter = TARGET_K_LADDER.filter(value => value < targetK - 1e-9);
  return [targetK, ...stricter].slice(0, limit);
}

// ---------------------------------------------------------------- 数据源与装配

import { and, eq } from "drizzle-orm";
import { catalogProducts } from "../../db/schema.js";
import { TRADITIONAL_MATERIALS } from "../../shared/traditional-materials.js";
import { VICP_BASELINE } from "../../shared/traditional-materials.js";
import type { DbExecutor } from "../../db/client.js";

export type MaterialComparisonPayload = {
  /** 客户的目标 K */
  targetK: number;
  /** 除保温层以外的固定热阻（来自推荐档位实测构造） */
  fixedResistance: number;
  /** 表头列：目标 K 档位，由严到宽 */
  targets: number[];
  /** 推荐出来的 VICP 档位（真实数值，不是反算） */
  vicp: {
    name: string;
    thicknessMm: number;
    kValue: number;
    lambda: number | null;
    correctionFactor: number | null;
    combustionGrade: string | null;
    /** 各目标 K 下这套系统所需厚度（按 λ 反算），用于展示更严档位还能不能压 */
    thicknessAtTargets?: ThicknessAtTarget[];
  } | null;
  materials: MaterialComparisonRow[];
  /** 固定热阻的口径：来自档位实测构造，还是表面换热阻+基层墙体 */
  fixedResistanceBasis?: FixedResistanceBasis | null;
  notes: string[];
  /**
   * 多套体系时每套各一份对比。
   * 材料厚度要按各自的基准热阻算，不能把两套挤进同一列；
   * 约定 vicp/materials 仍是第一套（老客户端照旧能看），variants 是全量。
   */
  variants?: MaterialComparisonVariant[];
};

export type MaterialComparisonVariant = {
  vicp: NonNullable<MaterialComparisonPayload["vicp"]>;
  fixedResistance: number;
  fixedResistanceBasis?: FixedResistanceBasis | null;
  materials: MaterialComparisonRow[];
  notes: string[];
};

/** 导热系数取哪个值：只给上限（MAX）的按上限算，保守。 */
export function effectiveLambda(product: {
  thermalConductivity: number | null;
  lambdaMax: number | null;
  lambdaMode: "SINGLE" | "MAX" | "RANGE" | null;
}): number | null {
  if (product.lambdaMode === "MAX" && product.lambdaMax != null) return product.lambdaMax;
  return product.thermalConductivity ?? product.lambdaMax;
}

/** 读产品管理里标记为「传统」且已发布的产品；这些就是对比表的对照列。 */
export async function loadTraditionalMaterials(_db: DbExecutor): Promise<TraditionalMaterialInput[]> {
  // 固定 5 种对标材料（口径来自对比表），不再按产品库登记结果取，
  // 避免各厂家参数口径不一导致客户看到与传统材料的对比数对不上。
  return TRADITIONAL_MATERIALS.map(material => ({
    id: material.id,
    name: material.name,
    level: material.level,
    combustionGrade: material.combustionGrade,
    thermalConductivity: material.thermalConductivity,
    correctionFactor: material.correctionFactor,
    thicknessRatioVsVicp: material.thicknessRatioVsVicp,
    thicknessCode: material.thicknessCode,
    ratioH05: material.ratioH05,
    ratioH08: material.ratioH08,
    thicknessOptionsMm: []
  }));
}

async function loadTraditionalMaterialsFromCatalog(db: DbExecutor): Promise<TraditionalMaterialInput[]> {
  const rows = await db
    .select({
      id: catalogProducts.id,
      name: catalogProducts.name,
      level: catalogProducts.specClass,
      thermalConductivity: catalogProducts.thermalConductivity,
      lambdaMax: catalogProducts.lambdaMax,
      lambdaMode: catalogProducts.lambdaMode,
      correctionFactor: catalogProducts.correctionFactor,
      combustionGrade: catalogProducts.combustionGradeCode,
      thicknessOptionsMm: catalogProducts.thicknessOptionsMm
    })
    .from(catalogProducts)
    .where(and(
      eq(catalogProducts.productCategory, "TRADITIONAL"),
      eq(catalogProducts.publishStatus, "PUBLISHED")
    ));
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    level: row.level,
    thermalConductivity: effectiveLambda(row),
    correctionFactor: row.correctionFactor,
    combustionGrade: row.combustionGrade,
    thicknessOptionsMm: [...(row.thicknessOptionsMm ?? [])].sort((left, right) => left - right)
  }));
}

/**
 * 装配对比数据。没有传统材料时返回 null——宁可不展示这张表，
 * 也不要产出一张只有 VICP 一列的"对比表"。
 */
const BASIS_NOTE: Record<FixedResistanceBasis, string> = {
  FROM_CANDIDATE: "固定热阻取自推荐档位（总热阻 − 保温层热阻）",
  SURFACE_PLUS_SUBSTRATE: "该档位未单列其他层热阻，固定热阻按内外表面换热阻 + 基层墙体计算",
  SURFACE_ONLY: "该档位未单列其他层热阻、基层墙体未登记，固定热阻仅计内外表面换热阻"
};

export function buildMaterialComparisonPayload(input: {
  materials: TraditionalMaterialInput[];
  targetK: number;
  fixedResistance: number;
  fixedResistanceBasis?: FixedResistanceBasis | null;
  vicp?: MaterialComparisonPayload["vicp"];
}): MaterialComparisonPayload | null {
  if (!input.materials.length) return null;
  const targets = comparisonTargetKs(input.targetK);
  if (!targets.length) return null;
  const basisText = input.fixedResistanceBasis ? BASIS_NOTE[input.fixedResistanceBasis] : "固定热阻按推荐档位构造确定";
  const notes = [
    `仅对比保温层厚度：${basisText}，固定热阻 ${input.fixedResistance.toFixed(3)} (m²·K)/W。`,
    "传统材料厚度按《VICP板与传统保温材料对比表》的厚度倍数换算（VICP 修正系数 1.25、其它材料 1.1 已折入倍数），向上取整到 1mm；实际工程尚需按产品标准与构造做法复核。"
  ];
  // VICP 也要算各目标 K 的所需厚度：只给一个实测值的话，
  // 更严的档位在表里全是「—」，客户没法判断同一套系统能压到多低。
  // 传统材料的厚度直接以它为基数乘对比表里的倍数。
  const vicpPayload = input.vicp ? (() => {
      /**
       * 用实测档位反推这套系统的等效导热系数，而不是直接套对比表的 ≤0.005。
       * 0.005 是单板理论值；实际系统含 6 层构造，直接套会让「K≤0.30 需 16mm」
       * 和「厂家 35mm」自相矛盾，客户一眼就看出不对。
       */
      const measured = input.vicp!.thicknessMm > 0 && input.vicp!.kValue > 0
        ? (() => {
          const totalR = 1 / input.vicp!.kValue;
          const insulationR = totalR - input.fixedResistance;
          return insulationR > 0.05 ? (input.vicp!.thicknessMm / 1000) / insulationR : null;
        })()
        : null;
      const lambda = measured ?? input.vicp!.lambda ?? VICP_BASELINE.thermalConductivity;
      return {
        ...input.vicp,
        lambda: Number(lambda.toFixed(4)),
        thicknessAtTargets: targets.map(targetK => {
          // 客户目标 K 这一档直接采用推荐档实测板厚：
          // 反算出来 24mm、推荐档却是 25mm 的话，下面材料 24×7=168 会和表里的 25mm 对不上账
          if (Math.abs(targetK - input.targetK) < 1e-9 && input.vicp!.kValue <= targetK + 1e-9) {
            return { targetK, thicknessMm: input.vicp!.thicknessMm, reason: "OK" as const };
          }
          return {
            targetK,
            ...requiredInsulationThickness({
              targetK,
              fixedResistance: input.fixedResistance,
              lambda,
              correctionFactor: input.vicp?.correctionFactor ?? 1
            })
          };
        })
      };
    })() : null;
  const vicpThicknessByTarget = new Map<number, number | null>(
    (vicpPayload?.thicknessAtTargets ?? []).map(item => [item.targetK, item.thicknessMm])
  );
  // 实测 λ 落在 0.008 附近就按 H08 那一档倍数换算，否则按 H05
  const vicpIsH08 = (vicpPayload?.lambda ?? 0) >= 0.0075;
  return {
    targetK: input.targetK,
    fixedResistance: input.fixedResistance,
    fixedResistanceBasis: input.fixedResistanceBasis ?? null,
    targets,
    vicp: vicpPayload,
    materials: buildMaterialComparisonRows({
      materials: input.materials,
      targetKs: targets,
      fixedResistance: input.fixedResistance,
      vicpThicknessByTarget,
      vicpIsH08
    }),
    notes
  };
}

// ---------------------------------------------------------------- 固定热阻来源

import { materialParameterVersions, materials } from "../../db/schema.js";

/** 内外表面换热阻的规范缺省值（GB 50176 冬季工况：内 0.11、外 0.04） */
export const DEFAULT_SURFACE_RESISTANCE = 0.15;

export type FixedResistanceBasis = "FROM_CANDIDATE" | "SURFACE_PLUS_SUBSTRATE" | "SURFACE_ONLY";

export type FixedResistanceResult = {
  value: number;
  basis: FixedResistanceBasis;
  /** 基层墙体热阻，用于说明与核对 */
  substrateResistance: number | null;
};

/**
 * 组合固定热阻。
 *
 * 优先用推荐档位自己的「总热阻 − 保温层热阻」——那是真实构造；
 * 但线上存在产品层热阻与总热阻相等的档位（整块板就是整个构造），相减为 0，
 * 这时改用「内外表面换热阻 + 基层墙体热阻」，并把口径写清楚，不假装是档位算出来的。
 */
export function composeFixedResistance(input: {
  direct: number | null;
  surfaceResistance: number;
  substrateResistance: number | null;
}): FixedResistanceResult | null {
  if (input.direct != null && Number.isFinite(input.direct) && input.direct > 0.01)
    return { value: input.direct, basis: "FROM_CANDIDATE", substrateResistance: input.substrateResistance };
  const substrate = input.substrateResistance != null && Number.isFinite(input.substrateResistance) && input.substrateResistance > 0
    ? input.substrateResistance
    : null;
  const surface = Number.isFinite(input.surfaceResistance) && input.surfaceResistance > 0 ? input.surfaceResistance : DEFAULT_SURFACE_RESISTANCE;
  if (substrate == null) return { value: surface, basis: "SURFACE_ONLY", substrateResistance: null };
  return { value: surface + substrate, basis: "SURFACE_PLUS_SUBSTRATE", substrateResistance: substrate };
}

/** 按材料名取已发布的导热系数，用于反算基层墙体热阻。 */
async function loadMaterialLambda(db: DbExecutor, name: string) {
  const rows = await db
    .select({
      lambda: materialParameterVersions.thermalConductivity,
      correctionFactor: materialParameterVersions.correctionFactor
    })
    .from(materials)
    .innerJoin(materialParameterVersions, eq(materialParameterVersions.materialId, materials.id))
    .where(and(
      eq(materials.name, name),
      eq(materials.status, "PUBLISHED"),
      eq(materialParameterVersions.status, "PUBLISHED")
    ));
  const row = rows[0];
  if (!row?.lambda) return null;
  return { lambda: row.lambda, correctionFactor: row.correctionFactor ?? 1 };
}

/** 读固定热阻：先用自己的档位，再用基层墙体，都没有就只算表面换热阻。 */
export async function resolveFixedResistance(db: DbExecutor, input: {
  totalResistance: number | null;
  productResistance: number | null;
  substrateMaterial?: string | null;
  substrateThicknessMm?: number | null;
  surfaceResistance?: number;
}): Promise<FixedResistanceResult | null> {
  const direct = input.totalResistance != null && input.productResistance != null
    ? input.totalResistance - input.productResistance
    : null;

  let substrateResistance: number | null = null;
  if ((direct == null || direct <= 0.01) && input.substrateMaterial && input.substrateThicknessMm) {
    const lambdaInfo = await loadMaterialLambda(db, input.substrateMaterial).catch(() => null);
    if (lambdaInfo) {
      const thicknessM = input.substrateThicknessMm / 1000;
      substrateResistance = thicknessM / (lambdaInfo.lambda * lambdaInfo.correctionFactor);
    }
  }
  return composeFixedResistance({
    direct,
    surfaceResistance: input.surfaceResistance ?? DEFAULT_SURFACE_RESISTANCE,
    substrateResistance
  });
}
