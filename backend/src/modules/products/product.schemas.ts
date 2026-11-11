import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";

export const catalogProductStatusSchema = z.enum(["ACTIVE", "DISABLED"]);

export const catalogSpecClassSchema = z.enum(["I", "II", "III"]);

/** 产品分类：VICP 复合板 / 传统保温材料 / 其他（未分类）。导入默认 OTHER 且置待分类，不自动猜 */
export const catalogProductCategorySchema = z.enum(["VICP", "TRADITIONAL", "OTHER"]);
/** 记录类型：具体产品 / 材料参考。材料参考只进对比，不进正式候选池 */
export const catalogRecordTypeSchema = z.enum(["PRODUCT", "MATERIAL_REFERENCE"]);
/** λ 录入形态：单值 / 上限 / 区间。上限与区间不得当作精确值代入计算 */
export const catalogLambdaModeSchema = z.enum(["SINGLE", "MAX", "RANGE"]);

export const catalogProductDto = z.object({
  id: z.uuid(),
  name: z.string(),
  categoryId: z.uuid().nullable(),
  summary: z.string().nullable(),
  productType: z.string().nullable(),
  specClass: catalogSpecClassSchema.nullable(),
  thermalConductivity: z.number().nullable(),
  correctionFactor: z.number().nullable(),
  thicknessOptionsMm: z.array(z.number()),
  status: catalogProductStatusSchema,
  productCategory: catalogProductCategorySchema,
  recordType: catalogRecordTypeSchema,
  lambdaMode: catalogLambdaModeSchema,
  lambdaMax: z.number().nullable(),
  combustionGradeCode: z.string().nullable(),
  combustionGradeStandard: z.string().nullable(),
  sourceText: z.string().nullable(),
  publishStatus: z.string(),
  recommendable: z.boolean(),
  comparable: z.boolean(),
  needsClassification: z.boolean(),
  sortOrder: z.number(),
  knowledgeDocumentIds: z.array(z.uuid()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

/** 产品字段基础形状：创建走 refine，更新走 partial（zod v4 不允许对含 refine 的对象调 partial） */
const catalogProductBase = z.object({
  name: z.string().trim().min(1, "请输入产品名称").max(160),
  categoryId: z.uuid("分类 ID 格式不正确").nullable().optional(),
  summary: z.string().trim().max(2000).nullable().optional(),
  productType: z.string().trim().max(80).nullable().optional(),
  specClass: catalogSpecClassSchema.nullable().optional(),
  thermalConductivity: z.number().positive().max(100).nullable().optional(),
  correctionFactor: z.number().positive().max(100).nullable().optional(),
  thicknessOptionsMm: z.array(z.number().positive().max(100000)).max(40).optional(),
  productCategory: catalogProductCategorySchema.optional(),
  recordType: catalogRecordTypeSchema.optional(),
  lambdaMode: catalogLambdaModeSchema.optional(),
  lambdaMax: z.number().positive().max(100).nullable().optional(),
  combustionGradeCode: z.string().trim().max(16).nullable().optional(),
  combustionGradeStandard: z.string().trim().max(80).nullable().optional(),
  sourceText: z.string().trim().max(2000).nullable().optional(),
  recommendable: z.boolean().optional(),
  comparable: z.boolean().optional(),
  needsClassification: z.boolean().optional(),
  status: catalogProductStatusSchema.optional(),
  sortOrder: z.number().int().min(0).max(99999).optional(),
  knowledgeDocumentIds: z.array(z.uuid()).max(50).optional()
});

/**
 * λ 形态与数值必须自洽，否则数据库 CHECK 会抛 500：
 * - SINGLE：不得给上限
 * - MAX：上限必须等于导热系数（原文只给了上限值）
 * - RANGE：上限必须存在且不小于导热系数
 */
export function assertLambdaConsistency(input: {
  lambdaMode?: "SINGLE" | "MAX" | "RANGE" | null;
  lambdaMax?: number | null;
  thermalConductivity?: number | null;
}): string | null {
  const mode = input.lambdaMode ?? "SINGLE";
  const max = input.lambdaMax ?? null;
  const lambda = input.thermalConductivity ?? null;
  if (mode === "SINGLE") return max == null ? null : "λ 为单值时不能填写上限";
  if (max == null) return mode === "MAX" ? "λ 为上限时必须填写上限值" : "λ 为区间时必须填写区间上限";
  if (lambda == null) return "填写 λ 区间/上限前请先填写导热系数";
  if (mode === "MAX" && max !== lambda) return "λ 为上限时，上限值必须等于导热系数";
  if (mode === "RANGE" && max < lambda) return "λ 区间上限不能小于下限（导热系数）";
  return null;
}

export const createCatalogProductBodySchema = catalogProductBase.superRefine((value, ctx) => {
  const message = assertLambdaConsistency(value);
  if (message) ctx.addIssue({ code: "custom", message, path: ["lambdaMax"] });
});
export const updateCatalogProductBodySchema = catalogProductBase.partial()
  .refine((value) => Object.keys(value).length > 0, "至少需要修改一个字段");

export const catalogProductParamsSchema = z.object({
  id: z.uuid("产品 ID 格式不正确")
});

/** 逐厚度规格：与产品 1:N，同一厚度只允许一条 */
export const productThicknessSpecSchema = z.object({
  thicknessMm: z.number().positive("厚度必须大于 0").max(2000, "厚度超出合理范围"),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional()
});

export const replaceThicknessSpecsBodySchema = z.object({
  items: z.array(productThicknessSpecSchema).max(60, "一次最多 60 个厚度")
}).refine(
  value => new Set(value.items.map(item => item.thicknessMm)).size === value.items.length,
  { message: "厚度不能重复" }
).refine(
  value => value.items.filter(item => item.isDefault).length <= 1,
  { message: "只能有一个默认厚度" }
);

export const catalogProductListQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(120).optional(),
  status: catalogProductStatusSchema.optional()
});

/** 对比对象可以是产品管理的产品，也可以是知识库图集里的构造档位（两套数据，结果里分开标来源） */
export const productCompareSourceSchema = z.object({
  source: z.enum(["PRODUCT", "KNOWLEDGE"]),
  id: z.string().trim().min(1).max(200)
});

export const productCompareBodySchema = z.object({
  /** 旧口径：只对比产品。与新 sources 二选一，优先 sources。 */
  productIds: z.array(z.uuid("产品 ID 格式不正确")).min(2, "至少选择 2 个产品").max(10, "一次最多对比 10 个产品").optional(),
  sources: z.array(productCompareSourceSchema).min(2, "至少选择 2 个对比对象").max(9, "一次最多对比 9 个对象").optional(),
  explainWithAi: z.boolean().optional()
});
export type ProductCompareSource = z.infer<typeof productCompareSourceSchema>;

/** VICP（产品/图集构造）对传统材料：给一个目标 K，比各自需要多少厚度 */
export const vicpVsTraditionalBodySchema = z.object({
  targetK: z.number().positive("目标传热系数要大于 0").max(5, "目标传热系数不合理"),
  vicpSources: z.array(productCompareSourceSchema).min(1, "至少选择一个 VICP 产品/构造").max(9, "一次最多对比 9 个 VICP 方案"),
  materialIds: z.array(z.string().trim().min(1)).max(10).optional()
});
