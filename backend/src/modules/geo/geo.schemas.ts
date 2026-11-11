import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";

const reviewStatusSchema = z.enum(["DRAFT", "PENDING_REVIEW", "APPROVED", "PUBLISHED", "DISABLED", "REJECTED"]);
const buildingTypeSchema = z.enum(["RESIDENTIAL", "PUBLIC"]);
const applicationPartSchema = z.enum(["EXTERNAL_WALL", "ROOF"]);

export const geoRegionParamsSchema = z.object({ id: z.uuid("地区 ID 格式不正确") });
export const geoRegionCodeParamsSchema = z.object({ code: z.string().trim().min(1).max(64) });

export const geoRegionListQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(80).optional(),
  provinceName: z.string().trim().max(40).optional(),
  climateZoneCode: z.string().trim().max(16).optional(),
  status: reviewStatusSchema.optional()
});

export const geoRegionCreateBodySchema = z.object({
  code: z.string().trim().min(2).max(64).optional(),
  name: z.string().trim().min(2, "城市名称至少 2 个字").max(80),
  shortName: z.string().trim().max(80).optional(),
  provinceName: z.string().trim().min(2, "省份至少 2 个字").max(40),
  climateZoneCode: z.string().trim().min(2).max(16),
  zoneLevelOne: z.string().trim().max(40).optional(),
  zoneLevelTwo: z.string().trim().max(40).optional(),
  mappingNote: z.string().trim().max(500).optional(),
  aliases: z.array(z.string().trim().min(1).max(40)).max(20).optional()
});

export const geoRegionUpdateBodySchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  shortName: z.string().trim().max(80).optional(),
  provinceName: z.string().trim().min(2).max(40).optional(),
  climateZoneCode: z.string().trim().min(2).max(16).optional(),
  zoneLevelOne: z.string().trim().max(40).optional(),
  zoneLevelTwo: z.string().trim().max(40).optional(),
  mappingNote: z.string().trim().max(500).optional(),
  aliases: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  nationalCode: z.string().trim().regex(/^\d{6}$/u, "国标行政区划代码应为 6 位数字").nullable().optional()
}).refine(value => Object.keys(value).length > 0, { message: "没有要修改的字段" });

/** 城市节能标准文本维护（居住/公共各一条） */
export const geoStandardTextBodySchema = z.object({
  buildingType: buildingTypeSchema,
  standardText: z.string().trim().min(4, "标准文本至少 4 个字").max(500),
  standardNo: z.string().trim().max(80).optional()
});

/** 审核动作：与 md_review_status 状态机一致，动作名独立成枚举便于前端按钮绑定 */
export const geoReviewActionSchema = z.object({
  action: z.enum(["SUBMIT", "APPROVE", "REJECT", "PUBLISH", "DISABLE"]),
  note: z.string().trim().max(500).optional()
});

export const geoClimateZoneListQuerySchema = paginationQuerySchema.extend({
  status: reviewStatusSchema.optional()
});

export const geoClimateZoneBodySchema = z.object({
  code: z.string().trim().regex(/^[1-5][A-D]$/u, "分区代码应为 1A–5D").optional(),
  name: z.string().trim().min(2).max(80),
  levelOneName: z.string().trim().max(40).optional(),
  designPrinciple: z.string().trim().max(500).optional(),
  sortOrder: z.number().int().min(0).max(999).optional()
});

/** C 端只读检索：只返回已发布地区 */
export const clientRegionSearchQuerySchema = z.object({
  keyword: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

export const clientStandardScopeQuerySchema = z.object({
  buildingType: buildingTypeSchema,
  applicationPart: applicationPartSchema.optional()
});

export const clientSystemListQuerySchema = z.object({
  applicationPart: applicationPartSchema.optional()
});

export type GeoRegionCreateBody = z.infer<typeof geoRegionCreateBodySchema>;
export type GeoRegionUpdateBody = z.infer<typeof geoRegionUpdateBodySchema>;
export type GeoReviewAction = z.infer<typeof geoReviewActionSchema>;
