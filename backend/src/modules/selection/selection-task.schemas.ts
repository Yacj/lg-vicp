import { z } from "zod";

export const selectionApplicationPartSchema = z.enum(["EXTERNAL_WALL", "ROOF"]);
export const selectionBuildingTypeSchema = z.enum(["RESIDENTIAL", "PUBLIC"]);
export const selectionCalcModeSchema = z.enum(["EQUIVALENT", "LAYERED"]);
export const selectionTargetKSourceSchema = z.enum(["USER_INPUT", "STANDARD_DERIVED", "UNVERIFIED_STANDARD"]);

export const selectionTaskParamsSchema = z.object({ conversationId: z.uuid() });

const partPatchSchema = z.object({
  applicationPart: selectionApplicationPartSchema,
  systemScope: z.array(z.uuid("体系 ID 格式不正确")).max(20).optional(),
  targetK: z.number().positive("目标 K 必须大于 0").max(10, "目标 K 超出合理范围").nullable().optional(),
  targetKComparator: z.enum(["LTE", "LT"]).optional(),
  targetKSource: selectionTargetKSourceSchema.nullable().optional(),
  calculationMode: selectionCalcModeSchema.nullable().optional()
}).strict();

/**
 * 条件增量：只提交本轮变化的字段。
 * 显式区分「未提供」与「提供了 null」——前者表示不改，后者表示清空。
 */
export const selectionTaskPatchBodySchema = z.object({
  expectedRevision: z.number().int().positive(),
  regionCode: z.string().trim().min(1).max(64).nullable().optional(),
  regionResolution: z.enum(["RESOLVED", "AMBIGUOUS", "UNVERIFIED"]).nullable().optional(),
  buildingType: selectionBuildingTypeSchema.nullable().optional(),
  comparisonRequested: z.boolean().optional(),
  parts: z.array(partPatchSchema).max(10).optional(),
  removeParts: z.array(selectionApplicationPartSchema).max(10).optional()
}).strict();

export const selectionActivePartBodySchema = z.object({ partId: z.uuid() });
