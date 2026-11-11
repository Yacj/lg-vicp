import { z } from "zod";
import { paginationQuerySchema } from "../../shared/pagination.js";

const calcModeSchema = z.enum(["EQUIVALENT", "LAYERED"]);
const partSchema = z.enum(["EXTERNAL_WALL", "ROOF"]);

export const thicknessRuleParamsSchema = z.object({ id: z.uuid("规则 ID 格式不正确") });
export const thicknessRuleSystemParamsSchema = z.object({ systemId: z.uuid("体系 ID 格式不正确") });

const thicknessRuleBase = z.object({
  calculationMode: calcModeSchema.nullable().optional(),
  applicationPart: partSchema.nullable().optional(),
  minThicknessMm: z.number().positive("最小厚度必须大于 0").max(2000, "最小厚度超出合理范围"),
  maxThicknessMm: z.number().positive("最大厚度必须大于 0").max(2000, "最大厚度超出合理范围").nullable().optional(),
  note: z.string().trim().max(500).nullable().optional()
});

export const thicknessRuleCreateSchema = thicknessRuleBase.refine(
  value => value.maxThicknessMm == null || value.maxThicknessMm >= value.minThicknessMm,
  { message: "最大厚度不能小于最小厚度", path: ["maxThicknessMm"] }
);

export const thicknessRuleUpdateSchema = thicknessRuleBase.partial();

export const thicknessRuleListQuerySchema = paginationQuerySchema.extend({
  systemId: z.uuid().optional(),
  status: z.enum(["DRAFT", "PENDING_REVIEW", "APPROVED", "PUBLISHED", "DISABLED", "REJECTED"]).optional()
});
