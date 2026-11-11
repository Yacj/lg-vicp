import type { DbExecutor } from "../../db/client.js";
import { and, eq, isNull } from "drizzle-orm";
import { constructionSchemes, knowledgeDocuments, knowledgePages } from "../../db/schema.js";
import { readPageRecognitionMeta } from "../../shared/page-recognition.js";
import { estimateThermalByTiers } from "./client-thermal-estimate.service.js";

/**
 * 逐层热工计算（与客户那张《VICP热工计算表格公式》完全同口径）：
 *
 *   单层热阻  R = δ / (λ · α)      δ 用米，α 是导热系数修正系数
 *   各层之和  ΣR
 *   总热阻    R₀ = Ri + ΣR + Re = 0.11 + ΣR + 0.04
 *   传热系数  K = 1 / R₀
 *
 * 数据来自图集页的确认层数据（confirmedStructuredData.systems[].layers），
 * 其中厚度为空的层就是保温层（可变层），由客户在页面上填。
 *
 * 为什么不直接用 B 端主数据 construction_layers：库里 103 个构造只有 2 个演示构造配了层与产品选项，
 * 而图集页里 156 个体系条目全都带层数据（152 个带 α 修正），这是唯一能覆盖客户的来源。
 */
const R_INNER = 0.11;
const R_OUTER = 0.04;

export type ComputeLayerInput = { name: string; thicknessMm: number | null; lambda: number | null; alpha: number | null };

export type ComputedLayer = {
  name: string;
  thicknessMm: number;
  lambda: number | null;
  alpha: number | null;
  resistance: number;
  variable: boolean;
};

/** 纯函数：不碰数据库，方便直接拿客户的 Excel 数值做对拍测试。 */
export function computeLayers(layers: ReadonlyArray<ComputeLayerInput>, thicknesses: readonly number[]) {
  const variableIndexes = layers.map((layer, index) => ({ layer, index }))
    .filter(item => item.layer.thicknessMm == null || item.layer.thicknessMm === 0).map(item => item.index);
  if (thicknesses.length && thicknesses.length !== variableIndexes.length) {
    return { ok: false as const, code: "THICKNESS_COUNT_MISMATCH", message: `这个构造有 ${variableIndexes.length} 个厚度可变层，需要逐个填厚度` };
  }
  const computed: ComputedLayer[] = [];
  for (const [index, layer] of layers.entries()) {
    const variable = variableIndexes.includes(index);
    const thicknessMm = variable ? Number(thicknesses[variableIndexes.indexOf(index)]) : Number(layer.thicknessMm);
    if (!Number.isFinite(thicknessMm) || thicknessMm <= 0) {
      return { ok: false as const, code: "THICKNESS_INVALID", message: `${layer.name} 的厚度不合法` };
    }
    const lambda = layer.lambda == null ? null : Number(layer.lambda);
    const alpha = layer.alpha == null ? null : Number(layer.alpha);
    if (!lambda || lambda <= 0) {
      return { ok: false as const, code: "LAMBDA_MISSING", message: `${layer.name} 缺少导热系数，无法计算` };
    }
    const resistance = (thicknessMm / 1000) / (lambda * (alpha && alpha > 0 ? alpha : 1));
    computed.push({ name: layer.name, thicknessMm, lambda, alpha, resistance, variable });
  }
  const sumR = computed.reduce((sum, layer) => sum + layer.resistance, 0);
  const r0 = R_INNER + sumR + R_OUTER;
  return {
    ok: true as const,
    layers: computed,
    variableIndexes,
    sumR,
    r0,
    kValue: 1 / r0
  };
}

const stripPartPrefix = (code: unknown) => String(code ?? "").replace(/^(外墙|屋面|屋顶)/, "").trim();
/** 退化到档位换算时用哪个厚度：优先客户刚填的那个，没有就用图集最薄档。 */
const thresholds = (input: { thicknesses?: number[], thicknessMm?: number }) =>
  Number(input.thicknessMm ?? input.thicknesses?.[0] ?? 0) || 25;

/** 从当前版本图集页里找这个构造的层数据；找不到返回 null（调用方退回档位换算）。 */
export async function findConstructionLayers(db: DbExecutor, scheme: { schemeCode: string, systemId: string }) {
  const rows = await db.select({
    pageId: knowledgePages.id,
    pageLabel: knowledgePages.pageLabel,
    documentTitle: knowledgeDocuments.title,
    insulationSystemId: knowledgeDocuments.insulationSystemId,
    metadata: knowledgePages.metadata
  }).from(knowledgePages)
    .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, knowledgePages.documentId))
    .where(and(
      eq(knowledgeDocuments.status, "ACTIVE"),
      isNull(knowledgeDocuments.deletedAt),
      eq(knowledgeDocuments.currentVersionId, knowledgePages.versionId)
    ));

  const code = stripPartPrefix(scheme.schemeCode);
  let best: { pageId: string, pageLabel: string | null, documentTitle: string, layers: ComputeLayerInput[], sameSystem: boolean, score: number } | null = null;
  for (const row of rows) {
    const data = readPageRecognitionMeta(row.metadata).confirmedStructuredData;
    for (const system of data?.systems ?? []) {
      const systemCode = stripPartPrefix(system.constructionCode) || stripPartPrefix(system.systemName);
      if (systemCode !== code) continue;
      const layers = (system.layers ?? [])
        .filter(layer => Number(layer.lambda) > 0)
        .map(layer => ({
          name: String(layer.name ?? "未命名层"),
          thicknessMm: layer.thicknessMm == null ? null : Number(layer.thicknessMm),
          lambda: layer.lambda == null ? null : Number(layer.lambda),
          alpha: layer.alpha == null ? null : Number(layer.alpha)
        }));
      if (!layers.length) continue;
      // 同一编号可能出现在多个体系里；优先取文档挂在本体系下的那一页
      const sameSystem = row.insulationSystemId === scheme.systemId;
      const score = (sameSystem ? 100 : 0) + layers.length;
      if (!best || score > best.score) {
        best = { pageId: row.pageId, pageLabel: row.pageLabel, documentTitle: row.documentTitle, layers, sameSystem, score };
      }
    }
  }
  return best;
}

/** C 端入口：优先逐层真算，缺层数据时退回图集档位换算，并如实标注口径。 */
export async function computeClientThermal(
  db: DbExecutor,
  input: { schemeId: string; thicknesses?: number[], thicknessMm?: number }
) {
  const [scheme] = await db.select({ id: constructionSchemes.id, code: constructionSchemes.schemeCode, name: constructionSchemes.name, systemId: constructionSchemes.systemId })
    .from(constructionSchemes)
    .where(and(eq(constructionSchemes.id, input.schemeId), eq(constructionSchemes.status, "PUBLISHED")))
    .limit(1);
  if (!scheme) {
    return { ok: false as const, code: "SCHEME_NOT_FOUND", message: "这个构造不存在或尚未发布" };
  }

  const found = await findConstructionLayers(db, { schemeCode: scheme.code, systemId: scheme.systemId });
  if (found) {
    /**
     * 图集页里「厚度为空」的层不一定都是保温层：有的页忘了填抹面胶浆厚度，
     * 如果一律当成要客户填，页面会冒出「请填写抹面胶浆厚度」这种没人答得上来的问题。
     * 规则：λ 最小的那个是保温层（必须填）；λ≤0.1 的其它空厚度层算多子层（也要填，如表二的包覆浆料）；
     * λ>0.1 的其它空厚度层（砂浆类）不参与计算并给出提示——它对 K 的影响在千分之一量级。
     */
    const nullIndexes = found.layers
      .map((layer, index) => ({ layer, index }))
      .filter(item => item.layer.thicknessMm == null || item.layer.thicknessMm === 0);
    const productEntry = [...nullIndexes].sort((left, right) => Number(left.layer.lambda ?? 99) - Number(right.layer.lambda ?? 99))[0];
    const skipped: string[] = [];
    const keepIndexes = new Set(found.layers.map((_, index) => index));
    for (const item of nullIndexes) {
      const isProduct = productEntry?.index === item.index;
      const lambda = Number(item.layer.lambda ?? 99);
      if (!isProduct && lambda > 0.1) {
        keepIndexes.delete(item.index);
        skipped.push(item.layer.name);
      }
    }
    const layers = found.layers.filter((_, index) => keepIndexes.has(index));
    const variableLayers = layers
      .map((layer, index) => ({ layer, index }))
      .filter(item => item.layer.thicknessMm == null || item.layer.thicknessMm === 0)
      .map(item => ({ index: item.index, name: item.layer.name, lambda: item.layer.lambda, alpha: item.layer.alpha }));
    const thicknesses = input.thicknesses?.length
      ? input.thicknesses
      : (variableLayers.length === 1 && input.thicknessMm ? [input.thicknessMm] : []);
    if (variableLayers.length && thicknesses.length !== variableLayers.length) {
      /**
       * 层数据拿到了但厚度没填齐：先不动算，把「要填哪几层」回给页面。
       * 这不是错误——多子层构造（包覆浆料 + 真空板 + 包浆）本来就该逐层填。
       */
      return {
        ok: true as const,
        source: "LAYERS" as const,
        needsThickness: true as const,
        scheme: { id: scheme.id, code: scheme.code, name: scheme.name },
        page: { pageId: found.pageId, pageLabel: found.pageLabel, documentTitle: found.documentTitle },
        layers: [],
        variableLayers,
        warnings: skipped.map(name => `图集页未标注「${name}」的厚度，本次计算未计入该层`),
        sumR: null,
        r0: null,
        kValue: null,
        method: "按图集确认构造层逐层计算：R = δ/(λ·α)，R₀ = 0.11 + ΣR + 0.04，K = 1/R₀"
      };
    }
    const computed = computeLayers(layers, thicknesses);
    if (!computed.ok) return computed;

    /**
     * 图集页会把「同一材料的多个厚度档」解析成并列的多层（例如石墨聚苯板 40/50/60 三层）。
     * 那是档位表，不是构造层，硬算出来 R 会翻几倍（实测 K 掉到 0.09）。
     * 这种情况不信逐层结果，退回图集档位换算并明确提示，避免给客户一个看着很像但错很多的数。
     */
    const fixedLayers = computed.layers.filter(layer => !layer.variable);
    const duplicateMaterial = new Set<string>();
    for (const [index, layer] of fixedLayers.entries()) {
      const sameMaterial = fixedLayers.filter((other, otherIndex) => otherIndex !== index
        && other.name === layer.name && other.lambda === layer.lambda && Math.abs(other.thicknessMm - layer.thicknessMm) > 1e-6);
      if (sameMaterial.length) duplicateMaterial.add(layer.name);
    }
    if (duplicateMaterial.size) {
      const fallback = await estimateThermalByTiers(db, { schemeId: scheme.id, thicknessMm: thresholds(input) });
      if (fallback.ok) {
        return {
          ok: true as const,
          source: "TIER_FIT" as const,
          needsThickness: false as const,
          scheme: { id: scheme.id, code: scheme.code, name: scheme.name },
          page: { pageId: found.pageId, pageLabel: found.pageLabel, documentTitle: found.documentTitle },
          layers: [],
          variableLayers: [],
          warnings: [`图集页把「${[...duplicateMaterial].join("、")}」的多个厚度档解析成了多层，逐层数据不可信，已改用图集档位换算`],
          sumR: null,
          r0: fallback.totalThermalResistance,
          kValue: fallback.kValue,
          method: fallback.method,
          estimate: fallback
        };
      }
    }

    return {
      ok: true as const,
      source: "LAYERS" as const,
      needsThickness: false as const,
      scheme: { id: scheme.id, code: scheme.code, name: scheme.name },
      page: { pageId: found.pageId, pageLabel: found.pageLabel, documentTitle: found.documentTitle },
      layers: computed.layers,
      variableLayers,
      warnings: skipped.map(name => `图集页未标注「${name}」的厚度，本次计算未计入该层`),
      sumR: Number(computed.sumR.toFixed(4)),
      r0: Number(computed.r0.toFixed(4)),
      kValue: Number(computed.kValue.toFixed(4)),
      method: "按图集确认构造层逐层计算：R = δ/(λ·α)，R₀ = 0.11 + ΣR + 0.04，K = 1/R₀"
    };
  }

  // 没有层数据：退回按图集档位换算，页面标注来源
  const estimate = await estimateThermalByTiers(db, {
    schemeId: scheme.id,
    thicknessMm: input.thicknessMm ?? input.thicknesses?.[0] ?? 0
  });
  if (!estimate.ok) return estimate;
  return {
    ok: true as const,
    source: "TIER_FIT" as const,
    needsThickness: false as const,
    scheme: { id: scheme.id, code: scheme.code, name: scheme.name },
    page: null,
    layers: [],
    variableLayers: [],
    warnings: ["这个构造在图集页里没有构造层数据，已退回按图集档位换算"],
    sumR: null,
    r0: estimate.totalThermalResistance,
    kValue: estimate.kValue,
    method: estimate.method,
    estimate
  };
}
