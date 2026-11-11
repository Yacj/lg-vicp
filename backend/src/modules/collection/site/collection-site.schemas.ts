import { z } from "zod";
import { paginationQuerySchema } from "../../../shared/pagination.js";

export const siteVisibilitySchema = z.enum(["PRIVATE", "B_ADMIN", "AUTHENTICATED"]);
export const siteTaskStatusSchema = z.enum([
  "PENDING",
  "RUNNING",
  "WAITING_CONFIRM",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELLED"
]);
export const siteRunStatusSchema = z.enum(["RUNNING", "COMPLETED", "PARTIAL", "FAILED", "CANCELLED"]);
export const siteFrequencySchema = z.enum(["MANUAL", "DAILY", "WEEKLY"]);
export const siteReviewStatusSchema = z.enum(["REVIEWED", "REJECTED"]);

export const siteLimitsSchema = z.object({
  maxPages: z.number().int().min(1).max(200).optional(),
  maxDepth: z.number().int().min(0).max(5).optional(),
  maxBytesPerPage: z.number().int().min(10_000).max(20 * 1024 * 1024).optional(),
  maxTotalBytes: z.number().int().min(100_000).max(200 * 1024 * 1024).optional(),
  maxDurationMs: z.number().int().min(5_000).max(1_800_000).optional(),
  minIntervalMs: z.number().int().min(200).max(60_000).optional()
}).partial();

export const createSiteTaskBodySchema = z.object({
  name: z.string().trim().min(1, "任务名称不能为空").max(160),
  sourceUrl: z.string().trim().url("起始站点 URL 格式不正确").max(2000),
  skillMarkdown: z.string().trim().min(1, "Skill 内容不能为空").max(20_000),
  remark: z.string().trim().max(1000).optional(),
  enabled: z.boolean().optional(),
  frequency: siteFrequencySchema.optional(),
  aiQueryEnabled: z.boolean().optional(),
  aiSummaryEnabled: z.boolean().optional(),
  visibility: siteVisibilitySchema.optional(),
  limits: siteLimitsSchema.optional()
});

export const updateSiteTaskBodySchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  sourceUrl: z.string().trim().url("起始站点 URL 格式不正确").max(2000).optional(),
  skillMarkdown: z.string().trim().min(1, "Skill 内容不能为空").max(20_000).optional(),
  remark: z.string().trim().max(1000).nullable().optional(),
  enabled: z.boolean().optional(),
  frequency: siteFrequencySchema.optional(),
  limits: siteLimitsSchema.optional()
}).refine((value) => Object.keys(value).length > 0, "至少需要修改一个字段");

export const reviewSiteRecordBodySchema = z.object({
  status: siteReviewStatusSchema
});

export const batchReviewSiteRecordsBodySchema = z.object({
  ids: z.array(z.uuid()).min(1, "请选择记录").max(200),
  status: siteReviewStatusSchema
});

export const batchDeleteSiteRecordsBodySchema = z.object({
  ids: z.array(z.uuid()).min(1, "请选择记录").max(200)
});

export const updateSiteAiSettingsBodySchema = z.object({
  aiQueryEnabled: z.boolean(),
  aiSummaryEnabled: z.boolean(),
  visibility: siteVisibilitySchema
});

export const siteTaskParamsSchema = z.object({
  id: z.uuid("采集任务 ID 格式不正确")
});

export const siteRunParamsSchema = z.object({
  runId: z.uuid("运行 ID 格式不正确")
});

export const siteRecordParamsSchema = z.object({
  id: z.uuid("采集记录 ID 格式不正确")
});

export const siteStatsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14)
});

/** 全局看板：按日/月/年分桶，limit 是桶数量（各粒度有上限，服务端再夹一次） */
export const siteOverviewStatsQuerySchema = z.object({
  granularity: z.enum(["day", "month", "year"]).default("day"),
  limit: z.coerce.number().int().min(1).max(90).optional()
});

export const siteTaskListQuerySchema = paginationQuerySchema.extend({
  keyword: z.string().trim().max(120).optional(),
  status: siteTaskStatusSchema.optional()
});

export const siteRecordListQuerySchema = paginationQuerySchema.extend({
  sourceId: z.uuid().optional(),
  runId: z.uuid().optional(),
  keyword: z.string().trim().max(120).optional(),
  runStatus: z.enum(["SUCCESS", "FAILED"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
});

export const searchCollectedRecordsQuerySchema = z.object({
  query: z.string().trim().min(2, "查询词至少 2 个字符").max(200),
  taskIds: z.array(z.uuid()).max(20).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(20).optional()
});
