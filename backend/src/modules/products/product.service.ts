import { and, asc, count, desc, eq, ilike, inArray, isNull } from "drizzle-orm";
import { TRADITIONAL_MATERIALS } from "../../shared/traditional-materials.js";
import type { FastifyRequest } from "fastify";
import type { Database } from "../../db/client.js";
import { catalogProductThicknessSpecs, catalogProducts, knowledgeDocuments, knowledgePages, productKnowledgeLinks } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { BusinessError, NotFoundError } from "../../shared/errors.js";
import { getPagination } from "../../shared/pagination.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { assertCombustionGradeCode } from "./combustion-grade.js";

function toIso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function toCatalogProductDto(
  row: typeof catalogProducts.$inferSelect,
  knowledgeDocumentIds: string[] = []
) {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    summary: row.summary,
    productType: row.productType,
    specClass: row.specClass,
    thermalConductivity: row.thermalConductivity,
    correctionFactor: row.correctionFactor,
    thicknessOptionsMm: row.thicknessOptionsMm ?? [],
    status: row.status,
    productCategory: row.productCategory,
    recordType: row.recordType,
    lambdaMode: row.lambdaMode,
    lambdaMax: row.lambdaMax,
    combustionGradeCode: row.combustionGradeCode,
    combustionGradeStandard: row.combustionGradeStandard,
    sourceText: row.sourceText,
    publishStatus: row.publishStatus,
    recommendable: row.recommendable,
    comparable: row.comparable,
    needsClassification: row.needsClassification,
    sortOrder: row.sortOrder,
    knowledgeDocumentIds,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  };
}

async function loadLinkMap(db: Database, productIds: string[]) {
  if (productIds.length === 0) return new Map<string, string[]>();
  const rows = await db.select().from(productKnowledgeLinks).where(inArray(productKnowledgeLinks.productId, productIds));
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const list = map.get(row.productId) ?? [];
    list.push(row.knowledgeDocumentId);
    map.set(row.productId, list);
  }
  return map;
}

async function replaceKnowledgeLinks(db: Database, productId: string, documentIds: string[]) {
  if (documentIds.length > 0) {
    const docs = await db.select({ id: knowledgeDocuments.id }).from(knowledgeDocuments)
      .where(and(inArray(knowledgeDocuments.id, documentIds), isNull(knowledgeDocuments.deletedAt)));
    if (docs.length !== documentIds.length) throw new BusinessError("部分知识资料不存在");
  }
  await db.delete(productKnowledgeLinks).where(eq(productKnowledgeLinks.productId, productId));
  if (documentIds.length > 0) {
    await db.insert(productKnowledgeLinks).values(documentIds.map((knowledgeDocumentId) => ({
      productId,
      knowledgeDocumentId
    })));
  }
}

export async function listCatalogProducts(db: Database, query: { page: number; pageSize: number; keyword?: string; status?: "ACTIVE" | "DISABLED" }) {
  const { skip, take } = getPagination(query.page, query.pageSize);
  const where = and(
    query.status ? eq(catalogProducts.status, query.status) : undefined,
    query.keyword ? ilike(catalogProducts.name, `%${query.keyword.replace(/[\\%_]/g, "\\$&")}%`) : undefined
  );
  const [items, [totalRow]] = await Promise.all([
    db.select().from(catalogProducts).where(where).orderBy(desc(catalogProducts.sortOrder), desc(catalogProducts.updatedAt)).offset(skip).limit(take),
    db.select({ value: count() }).from(catalogProducts).where(where)
  ]);
  const links = await loadLinkMap(db, items.map((item) => item.id));
  return {
    items: items.map((item) => toCatalogProductDto(item, links.get(item.id) ?? [])),
    total: totalRow?.value ?? 0,
    page: query.page,
    pageSize: query.pageSize
  };
}

export async function getCatalogProduct(db: Database, id: string) {
  const [row] = await db.select().from(catalogProducts).where(eq(catalogProducts.id, id)).limit(1);
  if (!row) throw new NotFoundError("产品不存在");
  const links = await loadLinkMap(db, [id]);
  return toCatalogProductDto(row, links.get(id) ?? []);
}

export async function createCatalogProduct(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  input: {
    name: string;
    categoryId?: string | null;
    summary?: string | null;
    productType?: string | null;
    specClass?: "I" | "II" | "III" | null;
    thermalConductivity?: number | null;
    correctionFactor?: number | null;
    thicknessOptionsMm?: number[];
    status?: "ACTIVE" | "DISABLED";
    sortOrder?: number;
    knowledgeDocumentIds?: string[];
    productCategory?: "VICP" | "TRADITIONAL" | "OTHER";
    recordType?: "PRODUCT" | "MATERIAL_REFERENCE";
    lambdaMode?: "SINGLE" | "MAX" | "RANGE";
    lambdaMax?: number | null;
    combustionGradeCode?: string | null;
    combustionGradeStandard?: string | null;
    sourceText?: string | null;
    recommendable?: boolean;
    comparable?: boolean;
    needsClassification?: boolean;
  }
) {
  await assertCombustionGradeCode(db, input.combustionGradeCode);
  const traditional = input.productCategory === "TRADITIONAL";
  const [created] = await db.insert(catalogProducts).values({
    name: input.name,
    categoryId: input.categoryId ?? null,
    summary: input.summary ?? null,
    productType: input.productType ?? null,
    specClass: input.specClass ?? null,
    thermalConductivity: input.thermalConductivity ?? null,
    correctionFactor: input.correctionFactor ?? null,
    thicknessOptionsMm: input.thicknessOptionsMm ?? [],
    status: input.status ?? "ACTIVE",
    sortOrder: input.sortOrder ?? 0,
    productCategory: input.productCategory ?? "OTHER",
    recordType: input.recordType ?? "PRODUCT",
    lambdaMode: input.lambdaMode ?? "SINGLE",
    lambdaMax: input.lambdaMax ?? null,
    combustionGradeCode: input.combustionGradeCode ?? null,
    combustionGradeStandard: input.combustionGradeStandard ?? null,
    sourceText: input.sourceText ?? null,
    // 材料参考恒不参与推荐（D11），避免调用方漏传导致材料进候选池
    recommendable: input.recordType === "MATERIAL_REFERENCE" ? false : (input.recommendable ?? true),
    comparable: traditional,
    needsClassification: input.needsClassification ?? (input.productCategory === undefined || input.productCategory === "OTHER"),
    createdById: actor.id
  }).returning();
  if (input.knowledgeDocumentIds) {
    await replaceKnowledgeLinks(db, created!.id, input.knowledgeDocumentIds);
  }
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_CREATED, targetType: "catalog_product", targetId: created!.id,
    afterJson: { name: created!.name }
  });
  return getCatalogProduct(db, created!.id);
}

export async function updateCatalogProduct(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: {
    name?: string;
    categoryId?: string | null;
    summary?: string | null;
    productType?: string | null;
    specClass?: "I" | "II" | "III" | null;
    thermalConductivity?: number | null;
    correctionFactor?: number | null;
    thicknessOptionsMm?: number[];
    status?: "ACTIVE" | "DISABLED";
    sortOrder?: number;
    knowledgeDocumentIds?: string[];
    productCategory?: "VICP" | "TRADITIONAL" | "OTHER";
    recordType?: "PRODUCT" | "MATERIAL_REFERENCE";
    lambdaMode?: "SINGLE" | "MAX" | "RANGE";
    lambdaMax?: number | null;
    combustionGradeCode?: string | null;
    combustionGradeStandard?: string | null;
    sourceText?: string | null;
    recommendable?: boolean;
    comparable?: boolean;
    needsClassification?: boolean;
  }
) {
  const [before] = await db.select().from(catalogProducts).where(eq(catalogProducts.id, id)).limit(1);
  if (!before) throw new NotFoundError("产品不存在");
  if (input.combustionGradeCode !== undefined) await assertCombustionGradeCode(db, input.combustionGradeCode);
  const category = input.productCategory ?? before.productCategory;
  const [updated] = await db.update(catalogProducts).set({
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    ...(input.productType !== undefined ? { productType: input.productType } : {}),
    ...(input.specClass !== undefined ? { specClass: input.specClass } : {}),
    ...(input.thermalConductivity !== undefined ? { thermalConductivity: input.thermalConductivity } : {}),
    ...(input.correctionFactor !== undefined ? { correctionFactor: input.correctionFactor } : {}),
    ...(input.thicknessOptionsMm !== undefined ? { thicknessOptionsMm: input.thicknessOptionsMm } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    ...(input.productCategory !== undefined ? { productCategory: input.productCategory } : {}),
    ...(input.recordType !== undefined ? { recordType: input.recordType } : {}),
    ...(input.lambdaMode !== undefined ? { lambdaMode: input.lambdaMode } : {}),
    ...(input.lambdaMax !== undefined ? { lambdaMax: input.lambdaMax } : {}),
    ...(input.combustionGradeCode !== undefined ? { combustionGradeCode: input.combustionGradeCode } : {}),
    ...(input.combustionGradeStandard !== undefined ? { combustionGradeStandard: input.combustionGradeStandard } : {}),
    ...(input.sourceText !== undefined ? { sourceText: input.sourceText } : {}),
    ...(input.recommendable !== undefined ? { recommendable: input.recommendable } : {}),
    comparable: category === "TRADITIONAL",
    ...(input.needsClassification !== undefined ? { needsClassification: input.needsClassification } : {}),
    updatedAt: new Date()
  }).where(eq(catalogProducts.id, id)).returning();
  if (input.knowledgeDocumentIds) {
    await replaceKnowledgeLinks(db, id, input.knowledgeDocumentIds);
  }
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_UPDATED, targetType: "catalog_product", targetId: id,
    beforeJson: before, afterJson: updated
  });
  return getCatalogProduct(db, id);
}

export async function deleteCatalogProduct(db: Database, request: FastifyRequest, actor: AuthUser, id: string) {
  const [before] = await db.select().from(catalogProducts).where(eq(catalogProducts.id, id)).limit(1);
  if (!before) throw new NotFoundError("产品不存在");
  await db.delete(catalogProducts).where(eq(catalogProducts.id, id));
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_DELETED, targetType: "catalog_product", targetId: id,
    beforeJson: before
  });
}

// 客户关心的四件事：导热系数、厚度（多档）、级别、防火等级，都要落进对比表
const COMPARE_FIELDS = ["name", "categoryId", "summary", "productType", "specClass", "thermalConductivity", "correctionFactor", "combustionGradeCode", "thicknessOptionsMm", "status", "sortOrder"] as const;

/** 按 id 批量取产品 DTO（含关联型号），供对比等只读场景复用。 */
export async function loadCatalogProductDtos(db: Database, ids: string[]) {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return new Map<string, ReturnType<typeof toCatalogProductDto>>();
  const rows = await db.select().from(catalogProducts).where(inArray(catalogProducts.id, uniqueIds));
  const links = await loadLinkMap(db, uniqueIds);
  return new Map(rows.map(row => [row.id, toCatalogProductDto(row, links.get(row.id) ?? [])]));
}

export async function compareCatalogProducts(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  productIds: string[],
  explainWithAi = false
) {
  const uniqueIds = [...new Set(productIds)];
  const rows = await db.select().from(catalogProducts).where(inArray(catalogProducts.id, uniqueIds));
  if (rows.length !== uniqueIds.length) throw new BusinessError("部分产品不存在");
  const links = await loadLinkMap(db, uniqueIds);
  const products = uniqueIds.map((id) => {
    const row = rows.find((item) => item.id === id)!;
    return toCatalogProductDto(row, links.get(id) ?? []);
  });
  const fields = COMPARE_FIELDS.map((field) => ({
    field,
    values: products.map((product) => ({ productId: product.id, value: product[field] })),
    same: products.every((product) => product[field] === products[0]![field])
  }));
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.PRODUCT_COMPARED, targetType: "catalog_product",
    afterJson: { productIds: uniqueIds, explainWithAi }
  });
  return {
    products,
    fields,
    /** 固定对标基准：5 种传统保温材料，参数口径与客户手里的对比表一致 */
    traditional: TRADITIONAL_MATERIALS.map(material => ({
      id: material.id,
      name: material.name,
      level: material.level,
      thermalConductivity: material.thermalConductivity,
      correctionFactor: material.correctionFactor,
      combustionGrade: material.combustionGrade,
      thicknessRatioVsVicp: material.thicknessRatioVsVicp
    })),
    aiExplanation: explainWithAi
      ? "P0 对比结果已给出主要字段差异。AI 解释复用已审核材料对比规则与 PRODUCT_COMPARE 提示词，不会覆盖服务端字段取值。"
      : null
  };
}

// ---------------------------------------------------------------- 逐厚度规格

/**
 * 读取产品的逐厚度规格。
 * 与历史 thicknessOptionsMm 并存：后者是兼容字段，前者才是逐厚度明细（是否默认、排序）。
 */
export async function listProductThicknessSpecs(db: Database, productId: string) {
  const [product] = await db.select({ id: catalogProducts.id }).from(catalogProducts).where(eq(catalogProducts.id, productId)).limit(1);
  if (!product) throw new NotFoundError("产品不存在");
  return db.select().from(catalogProductThicknessSpecs)
    .where(eq(catalogProductThicknessSpecs.productId, productId))
    .orderBy(asc(catalogProductThicknessSpecs.sortOrder), asc(catalogProductThicknessSpecs.thicknessMm));
}

/**
 * 整表替换产品的厚度规格。
 *
 * 用「替换」而不是逐条增删：厚度表是产品的一个整体属性，
 * 前端一次提交完整清单，后端一次落库，避免部分成功导致清单与实际不一致。
 */
export async function replaceProductThicknessSpecs(
  db: Database,
  request: FastifyRequest,
  actor: AuthUser,
  productId: string,
  items: Array<{ thicknessMm: number; isDefault?: boolean; sortOrder?: number }>
) {
  const [product] = await db.select({ id: catalogProducts.id }).from(catalogProducts).where(eq(catalogProducts.id, productId)).limit(1);
  if (!product) throw new NotFoundError("产品不存在");

  return db.transaction(async (tx) => {
    const before = await tx.select().from(catalogProductThicknessSpecs).where(eq(catalogProductThicknessSpecs.productId, productId));
    await tx.delete(catalogProductThicknessSpecs).where(eq(catalogProductThicknessSpecs.productId, productId));
    if (items.length) {
      await tx.insert(catalogProductThicknessSpecs).values(items.map((item, index) => ({
        productId,
        thicknessMm: item.thicknessMm,
        isDefault: item.isDefault ?? false,
        sortOrder: item.sortOrder ?? index
      })));
    }
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.PRODUCT_UPDATED, targetType: "catalog_product_thickness", targetId: productId,
      beforeJson: { count: before.length, thickness: before.map(row => row.thicknessMm) },
      afterJson: { count: items.length, thickness: items.map(item => item.thicknessMm) }
    });
    return tx.select().from(catalogProductThicknessSpecs)
      .where(eq(catalogProductThicknessSpecs.productId, productId))
      .orderBy(asc(catalogProductThicknessSpecs.sortOrder), asc(catalogProductThicknessSpecs.thicknessMm));
  });
}

// ---------------------------------------------------------------- 知识库产品候选

export interface KnowledgeProductCandidate {
  id: string
  source: "KNOWLEDGE"
  /** 页面级体系名（如「Ⅲ型VICP薄抹灰外保温系统」） */
  pageTitle: string | null
  systemName: string
  constructionCode: string | null
  /** 该页 systems 里的序号：有的图集页没写构造编号，只靠编号会造成同一页多条候选 id 相同 */
  systemIndex: number
  thicknessMm: number
  kValue: number | null
  totalThermalResistance: number | null
  pageId: string
  pageLabel: string | null
}

/**
 * 列出知识库里的产品候选：图集页确认后的构造档位（体系 × 厚度档）。
 *
 * B 端对比既要产品管理里的产品，也要知识库里的构造，
 * 但两者数据源不同，必须带 source 区分，否则客户分不清哪个是登记产品、哪个是图集做法。
 */
export async function listKnowledgeProductCandidates(db: Database, limit = 2000): Promise<KnowledgeProductCandidate[]> {
  const pages = await db.select({ id: knowledgePages.id, pageLabel: knowledgePages.pageLabel, metadata: knowledgePages.metadata })
    .from(knowledgePages).limit(800);
  const items: KnowledgeProductCandidate[] = [];
  for (const page of pages) {
    const data = (page.metadata as { confirmedStructuredData?: { pageTitle?: string, systems?: Array<Record<string, unknown>> } } | null)?.confirmedStructuredData;
    const systems = data?.systems ?? [];
    for (const [systemIndex, system] of systems.entries()) {
      const options = Array.isArray(system.options) ? system.options as Array<Record<string, unknown>> : [];
      for (const option of options) {
        if (option.thicknessMm == null) continue;
        items.push({
          /**
           * id 里带上 systems 序号：有些页没写构造编号，只拼 `pageId::40` 会让同一页的不同体系
           * 撞成同一个 id，勾了 A1-4 结果却按 A1-3 出数。
           */
          id: `${page.id}:${systemIndex}:${String(option.thicknessMm)}`,
          source: "KNOWLEDGE",
          // metadata 里的 systemName 存的是构造编号，真正的体系名在页面标题上
          pageTitle: data?.pageTitle ? String(data.pageTitle).replace(/（.*?）$/, "") : null,
          systemName: String(system.systemName ?? system.name ?? ""),
          constructionCode: system.constructionCode ? String(system.constructionCode) : null,
          systemIndex,
          thicknessMm: Number(option.thicknessMm),
          kValue: option.kValue != null ? Number(option.kValue) : null,
          totalThermalResistance: option.totalThermalResistance != null ? Number(option.totalThermalResistance) : null,
          pageId: page.id,
          pageLabel: page.pageLabel ?? null
        });
        if (items.length >= limit) return items;
      }
    }
  }
  return items;
}
