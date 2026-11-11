import type { FastifyRequest } from "fastify";
import { inArray } from "drizzle-orm";
import type { AuthUser } from "../../shared/auth-user.js";
import type { Database } from "../../db/client.js";
import { knowledgePages } from "../../db/schema.js";
import { BusinessError } from "../../shared/errors.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { listKnowledgeProductCandidates, loadCatalogProductDtos } from "./product.service.js";
import { TRADITIONAL_MATERIALS } from "../../shared/traditional-materials.js";
import { fitTierPoints } from "../thermal/client-thermal-estimate.service.js";
import type { ProductCompareSource } from "./product.schemas.js";

/**
 * 产品对比（B 端）：客户勾哪几个就比哪几个，产品管理的产品和知识库图集构造可以混着比。
 *
 * 以前只能比产品，知识库那张表是单独列出来「仅供参考」的，客户得自己左右横跳对数字。
 * 现在统一成一张矩阵：行是对比维度，列是勾选的对象，每列标清来源（产品管理 / 图集知识库），
 * 与 AI 对话里那张对比表是同一个读法。
 */
export const COMPARE_DIMENSIONS = [
  { key: "source", label: "来源", unit: null },
  { key: "name", label: "体系 / 产品", unit: null },
  { key: "spec", label: "规格 / 构造编号", unit: null },
  { key: "thickness", label: "保温层厚度", unit: "mm" },
  { key: "lambda", label: "导热系数 λ", unit: "W/(m·K)" },
  { key: "alpha", label: "修正系数 α", unit: null },
  { key: "kValue", label: "传热系数 K", unit: "W/(m²·K)" },
  { key: "resistance", label: "总热阻 R₀", unit: "(m²·K)/W" },
  { key: "grade", label: "燃烧性能等级", unit: null }
] as const;

export type CompareDimensionKey = typeof COMPARE_DIMENSIONS[number]["key"];
export type CompareItem = {
  key: string;
  source: "PRODUCT" | "KNOWLEDGE";
  sourceLabel: string;
  title: string;
  subtitle: string | null;
  cells: Record<CompareDimensionKey, string>;
};

const dash = (value: unknown) => {
  if (value == null || value === "") return "—";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return String(value);
};

/**
 * 知识库候选的 id 形如 `pageId:constructionCode:thicknessMm`，但 constructionCode 可能是空串，
 * 靠拆字符串会漏（`pageId::25`）。这里直接用候选清单按 id 反查，字段都现成的，不猜。
 */

/** 从图集页的构造层里取保温层的 λ 与 α：厚度为空的层是保温层，没有就用导热系数最小的那层。 */
export function productLayerOf(layers: Array<Record<string, unknown>>) {
  const candidates = layers.filter(layer => Number(layer.lambda) > 0);
  const variable = candidates.find(layer => layer.thicknessMm == null || Number(layer.thicknessMm) === 0);
  const picked = variable ?? [...candidates].sort((left, right) => Number(left.lambda) - Number(right.lambda))[0];
  if (!picked) return { lambda: null as number | null, alpha: null as number | null };
  return {
    lambda: picked.lambda == null ? null : Number(picked.lambda),
    alpha: picked.alpha == null ? null : Number(picked.alpha)
  };
}

export async function compareProductSources(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  sources: ProductCompareSource[],
  explainWithAi = false
) {
  const unique = [...new Map(sources.map(item => [`${item.source}:${item.id}`, item])).values()];
  if (unique.length < 2) throw new BusinessError("至少选择 2 个对比对象");

  const productIds = unique.filter(item => item.source === "PRODUCT").map(item => item.id);
  const knowledgeIds = unique.filter(item => item.source === "KNOWLEDGE").map(item => item.id);
  const candidates = knowledgeIds.length ? await listKnowledgeProductCandidates(db) : [];
  const knowledgeById = new Map(candidates.filter(item => knowledgeIds.includes(item.id)).map(item => [item.id, item]));
  const unknownKnowledge = knowledgeIds.filter(id => !knowledgeById.has(id));
  if (unknownKnowledge.length) throw new BusinessError("知识库对比对象已失效，请刷新后重选");

  const products = await loadCatalogProductDtos(db, productIds);
  if (products.size !== productIds.length) throw new BusinessError("部分产品不存在");

  const pageIds = [...new Set([...knowledgeById.values()].map(item => item.pageId))];
  const pages = pageIds.length
    ? await db.select({ id: knowledgePages.id, pageLabel: knowledgePages.pageLabel, metadata: knowledgePages.metadata })
      .from(knowledgePages).where(inArray(knowledgePages.id, pageIds))
    : [];
  const pageMap = new Map(pages.map(page => [page.id, page]));

  const items: CompareItem[] = unique.map((ref) => {
    if (ref.source === "PRODUCT") {
      const product = products.get(ref.id);
      if (!product) throw new BusinessError("部分产品不存在");
      const spec = [product.productType, product.specClass].filter(Boolean).join(" / ");
      const thickness = Array.isArray(product.thicknessOptionsMm) && product.thicknessOptionsMm.length
        ? `${product.thicknessOptionsMm.join(" / ")} mm`
        : "—";
      return {
        key: `PRODUCT:${ref.id}`,
        source: "PRODUCT" as const,
        sourceLabel: "产品管理",
        title: product.name,
        subtitle: spec || null,
        cells: {
          source: "产品管理",
          name: product.name,
          spec: spec || "—",
          // 产品管理的厚度是备选规格列表，不是某一层的确定厚度，所以 K/R 在这里算不出来
          thickness,
          lambda: dash(product.thermalConductivity),
          alpha: dash(product.correctionFactor),
          kValue: "—",
          resistance: "—",
          grade: dash(product.combustionGradeCode)
        }
      };
    }

    const candidate = knowledgeById.get(ref.id);
    if (!candidate) throw new BusinessError("知识库对比对象已失效，请刷新后重选");
    const page = pageMap.get(candidate.pageId);
    if (!page) throw new BusinessError("知识库对比对象已失效，请刷新后重选");
    const data = (page.metadata as { confirmedStructuredData?: { pageTitle?: string, systems?: Array<Record<string, unknown>> } } | null)?.confirmedStructuredData;
    // 按序号取，不按编号匹配：编号为空时同一页会有多条同编号的体系
    const systems = data?.systems ?? [];
    const system = systems[candidate.systemIndex]
      ?? systems.find(item => String(item.constructionCode ?? "") === String(candidate.constructionCode ?? ""));
    if (!system) throw new BusinessError(`图集页里找不到构造 ${candidate.constructionCode ?? candidate.systemName}`);
    const options = Array.isArray(system.options) ? system.options as Array<Record<string, unknown>> : [];
    const option = options.find(item => Number(item.thicknessMm) === candidate.thicknessMm);
    if (!option) throw new BusinessError(`构造 ${candidate.constructionCode ?? candidate.systemName} 没有 ${candidate.thicknessMm}mm 这一档`);
    const layers = Array.isArray(system.layers) ? system.layers as Array<Record<string, unknown>> : [];
    const { lambda, alpha } = productLayerOf(layers);
    const pageTitle = data?.pageTitle ? String(data.pageTitle).replace(/（.*?）$/, "") : String(system.systemName ?? "");
    /**
     * 一页里可能有好几套构造（A1-3 / A1-4…），页面标题只说明这一页叫什么，
     * 用页面标题当列名会让两列长得一模一样，所以列名优先用这套构造自己的编号/名称。
     */
    const systemLabel = String(candidate.constructionCode ?? "").trim() || String(system.systemName ?? "").trim() || pageTitle;
    const displayCode = systemLabel || "—";
    return {
      key: `KNOWLEDGE:${ref.id}`,
      source: "KNOWLEDGE" as const,
      sourceLabel: "图集知识库",
      title: systemLabel || "未命名构造",
      // 同一构造的不同厚度会长得一模一样，列头把厚度带上，客户才知道这列比的是什么
      subtitle: [pageTitle && pageTitle !== systemLabel ? pageTitle : null, `第 ${page.pageLabel ?? "—"} 页`, `${candidate.thicknessMm}mm`].filter(Boolean).join(" · "),
      cells: {
        source: "图集知识库",
        name: systemLabel || "—",
        spec: displayCode,
        thickness: `${candidate.thicknessMm}`,
        lambda: dash(lambda),
        alpha: dash(alpha),
        kValue: dash(option.kValue),
        resistance: dash(option.totalThermalResistance),
        grade: dash(option.combustionGrade ?? null)
      }
    };
  });

  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_COMPARED, targetType: "catalog_product",
    afterJson: { sources: unique, explainWithAi }
  });

  const hasProduct = items.some(item => item.source === "PRODUCT");
  return {
    items,
    dimensions: COMPARE_DIMENSIONS.map(dimension => ({
      key: dimension.key,
      label: dimension.label,
      unit: dimension.unit,
      values: items.map(item => ({ key: item.key, display: item.cells[dimension.key] }))
    })),
    /** 固定 5 种传统保温材料，口径与客户手里的对比表一致（与产品对比口径共用） */
    traditional: TRADITIONAL_MATERIALS.map(material => ({
      id: material.id,
      name: material.name,
      level: material.level,
      thermalConductivity: material.thermalConductivity,
      correctionFactor: material.correctionFactor,
      combustionGrade: material.combustionGrade,
      thicknessRatioVsVicp: material.thicknessRatioVsVicp
    })),
    notes: [
      ...(hasProduct ? ["产品管理的对象只给到产品参数；传热系数 K 与总热阻要按具体构造层算，产品行不做推算，显示为「—」。"] : []),
      "知识库对象的数据来自图集页的确认层与档位，K 为该档位图集值。"
    ],
    aiExplanation: explainWithAi
      ? "对比结果以上表为准；AI 文字说明尚未接入，避免覆盖服务端字段取值。"
      : null
  };
}

/* ------------------------------------------------------------------ *
 * VICP vs 传统材料：这才是「产品对比」的本意
 * 左边是我们自己的 VICP 产品/构造，右边是岩棉板、XPS 这些传统保温材料，
 * 比的是「同一个目标 K 下，各要多少厚度」，与 AI 对话里那张表同口径。
 * ------------------------------------------------------------------ */

/** 表面换热阻之和（内 0.11 + 外 0.04），没有构造层时的兜底基准 */
const SURFACE_RESISTANCE = 0.15;
/** 产品没绑构造时的兜底基准：200mm 钢筋混凝土（λ=1.74） */
const DEFAULT_SUBSTRATE_RESISTANCE = 200 / 1000 / 1.74;

export type VicpBar = {
  key: string;
  source: "PRODUCT" | "KNOWLEDGE";
  title: string;
  subtitle: string | null;
  /** 目标 K 下需要的保温层厚度；产品未绑构造时为按目标反算的估算值 */
  thicknessMm: number | null;
  kValue: number | null;
  lambda: number | null;
  alpha: number | null;
  grade: string | null;
  /** 非保温层热阻（基层 + 表面换热阻），传统材料的厚度按这个基准反算 */
  baseResistance: number;
  estimated: boolean;
  warnings: string[];
};

export type TraditionalRow = {
  id: string;
  name: string;
  lambda: number;
  alpha: number;
  grade: string;
  thicknessMm: number;
  /** 相对同表 VICP 的厚度倍数 */
  ratio: number | null;
};

/** 按目标 K 与基准热阻，反算某材料需要的厚度（mm，向上取整） */
export function thicknessAtTarget(targetK: number, baseResistance: number, lambda: number, alpha = 1) {
  const totalResistance = 1 / targetK;
  const insulationResistance = totalResistance - baseResistance;
  if (!(insulationResistance > 0) || !(lambda > 0)) return 0;
  return Math.ceil(insulationResistance * lambda * alpha * 1000);
}

async function resolveVicpBars(db: Database, sources: ProductCompareSource[], targetK: number): Promise<VicpBar[]> {
  const knowledgeIds = sources.filter(item => item.source === "KNOWLEDGE").map(item => item.id);
  const productIds = sources.filter(item => item.source === "PRODUCT").map(item => item.id);
  const candidates = knowledgeIds.length ? await listKnowledgeProductCandidates(db) : [];
  const candidateById = new Map(candidates.filter(item => knowledgeIds.includes(item.id)).map(item => [item.id, item]));
  const products = await loadCatalogProductDtos(db, productIds);

  const pageIds = [...new Set([...candidateById.values()].map(item => item.pageId))];
  const pages = pageIds.length
    ? await db.select({ id: knowledgePages.id, pageLabel: knowledgePages.pageLabel, metadata: knowledgePages.metadata })
      .from(knowledgePages).where(inArray(knowledgePages.id, pageIds))
    : [];
  const pageMap = new Map(pages.map(page => [page.id, page]));

  return sources.map((ref) => {
    if (ref.source === "PRODUCT") {
      const product = products.get(ref.id);
      if (!product) throw new BusinessError("部分产品不存在");
      const lambda = Number(product.thermalConductivity ?? 0) || null;
      const alpha = Number(product.correctionFactor ?? 1) || 1;
      const baseResistance = SURFACE_RESISTANCE + DEFAULT_SUBSTRATE_RESISTANCE;
      const thickness = lambda ? thicknessAtTarget(targetK, baseResistance, lambda, alpha) : null;
      return {
        key: `PRODUCT:${ref.id}`,
        source: "PRODUCT" as const,
        title: product.name,
        subtitle: [product.productType, product.specClass].filter(Boolean).join(" / ") || null,
        thicknessMm: thickness,
        kValue: null,
        lambda,
        alpha,
        grade: product.combustionGradeCode ?? null,
        baseResistance,
        estimated: true,
        warnings: ["产品未绑定构造层，厚度按「表面换热阻 + 200mm 钢筋混凝土」估算"]
      };
    }

    const candidate = candidateById.get(ref.id);
    if (!candidate) throw new BusinessError("知识库对比对象已失效，请刷新后重选");
    const page = pageMap.get(candidate.pageId);
    if (!page) throw new BusinessError("知识库对比对象已失效，请刷新后重选");
    const data = (page.metadata as { confirmedStructuredData?: { pageTitle?: string, systems?: Array<Record<string, unknown>> } } | null)?.confirmedStructuredData;
    const systems = data?.systems ?? [];
    const system = systems[candidate.systemIndex] ?? systems.find(item => String(item.constructionCode ?? "") === String(candidate.constructionCode ?? ""));
    if (!system) throw new BusinessError(`图集页里找不到构造 ${candidate.constructionCode ?? candidate.systemName}`);
    const options = (Array.isArray(system.options) ? system.options as Array<Record<string, unknown>> : [])
      .filter(item => item.kValue != null && item.thicknessMm != null)
      .map(item => ({ thicknessMm: Number(item.thicknessMm), kValue: Number(item.kValue), totalThermalResistance: item.totalThermalResistance == null ? null : Number(item.totalThermalResistance) }))
      .sort((left, right) => left.thicknessMm - right.thicknessMm);
    if (!options.length) throw new BusinessError(`构造 ${candidate.constructionCode ?? candidate.systemName} 没有可用档位`);
    // 达标的最薄档；全都不达标时退到 K 最小的那档，并明确提示
    const qualified = options.filter(option => option.kValue <= targetK + 1e-9);
    const picked = qualified[0] ?? [...options].sort((left, right) => left.kValue - right.kValue)[0]!;
    const layers = Array.isArray(system.layers) ? system.layers as Array<Record<string, unknown>> : [];
    const { lambda, alpha } = productLayerOf(layers);
    /**
     * 基准热阻优先用这一档的实测总热阻直接相减：base = R₀ − δ/(λ·α)。
     * 拟合只在缺总热阻时兜底——档位区间窄、K 变化不呈直线时，拟合出的截距会严重偏大
     * （实测 A1-4 拟合出 2.55，直接相减只有 2.05），传统材料厚度会因此算小一半。
     */
    const directBase = picked.totalThermalResistance != null && lambda
      ? picked.totalThermalResistance - (picked.thicknessMm / 1000) / (lambda * (alpha || 1))
      : null;
    const baseResistance = directBase != null && directBase > 0
      ? directBase
      : (fitTierPoints(options)?.baseResistance ?? SURFACE_RESISTANCE + DEFAULT_SUBSTRATE_RESISTANCE);
    const systemLabel = String(candidate.constructionCode ?? "").trim() || String(system.systemName ?? "").trim() || String(data?.pageTitle ?? "");
    const warnings: string[] = [];
    if (!qualified.length) warnings.push(`这套构造最薄达标档是 ${picked.thicknessMm}mm（K=${picked.kValue}），仍未满足目标 K=${targetK}`);
    /**
     * 基准热阻是「总热阻 − 保温层热阻」倒推出来的，正常墙体在 0.2~0.6。
     * 超过 1.0 说明这一页的档位与层数据对不上（K 明显偏低），
     * 继续往下算传统材料厚度会得到「岩棉比 VICP 还薄」这种反常识结果，必须提示核对。
     */
    if (baseResistance > 1) warnings.push(`这套构造反推的基准热阻 ${baseResistance.toFixed(2)} 明显偏高，图集档位与层数据可能不一致，对比结果请先核对`);
    return {
      key: `KNOWLEDGE:${ref.id}`,
      source: "KNOWLEDGE" as const,
      title: systemLabel || "未命名构造",
      subtitle: [`第 ${page.pageLabel ?? "—"} 页`, `${picked.thicknessMm}mm`].join(" · "),
      thicknessMm: picked.thicknessMm,
      kValue: picked.kValue,
      lambda,
      alpha,
      grade: null,
      baseResistance,
      estimated: false,
      warnings
    };
  });
}

export async function compareVicpWithTraditional(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  input: { targetK: number; vicpSources: ProductCompareSource[]; materialIds?: string[] }
) {
  if (!(input.targetK > 0)) throw new BusinessError("目标传热系数要大于 0");
  const bars = await resolveVicpBars(db, input.vicpSources, input.targetK);
  const materials = TRADITIONAL_MATERIALS.filter(material =>
    !input.materialIds?.length || input.materialIds.includes(material.id));

  const tables = bars.map((bar) => {
    const rows: TraditionalRow[] = materials.map((material) => {
      const thickness = thicknessAtTarget(input.targetK, bar.baseResistance, material.thermalConductivity, material.correctionFactor ?? 1);
      return {
        id: material.id,
        name: material.name,
        lambda: material.thermalConductivity,
        alpha: material.correctionFactor ?? 1,
        grade: material.combustionGrade,
        thicknessMm: thickness,
        ratio: bar.thicknessMm && bar.thicknessMm > 0 ? Number((thickness / bar.thicknessMm).toFixed(1)) : null
      };
    });
    return { vicp: bar, rows };
  });

  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_COMPARED, targetType: "catalog_product",
    afterJson: { mode: "VICP_VS_TRADITIONAL", targetK: input.targetK, sources: input.vicpSources, materialIds: input.materialIds ?? null }
  });

  return {
    targetK: input.targetK,
    tables,
    notes: [
      `同一目标 K=${input.targetK} 下各自需要的保温层厚度，VICP 取图集达标的最薄档，传统材料按同一基准热阻反算并向上取整到 1mm。`,
      "产品行的构造层未在系统里登记，厚度按「表面换热阻 + 200mm 钢筋混凝土」估算，仅供量级参考。",
      "实际工程仍需按产品标准、构造做法与当地节能标准复核。"
    ]
  };
}
