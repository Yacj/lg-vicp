import { tool } from "ai";
import { z } from "zod";
import { searchCollectedRecords } from "../../collection/site/collection-search.service.js";
import { runRegisteredTool, type ToolRuntimeContext } from "./tool-runtime.js";
import { toolOk } from "./tool-output.js";

export const searchCollectedRecordsInput = z.object({
  query: z.string().trim().min(2, "查询词至少 2 个字符").max(200)
    .describe("要检索的采集内容关键词，例如「外墙保温 燃烧性能」"),
  taskIds: z.array(z.uuid()).max(20).optional()
    .describe("限定采集任务 ID；不确定时省略，由后端按可见范围过滤"),
  dateRange: z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "日期格式 YYYY-MM-DD").optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "日期格式 YYYY-MM-DD").optional()
  }).optional().describe("采集时间范围；只填到日"),
  limit: z.number().int().min(1).max(20).optional().describe("返回条数，默认 8")
});

/**
 * 只读检索：站外采集记录。
 * 权限、可见范围、AI 开关、参数化检索全部由 Backend 执行，模型不能传 SQL。
 */
export function createSearchCollectedRecordsTool(ctx: ToolRuntimeContext) {
  return tool({
    description: `
      检索「已授权 AI 查询」的站外网站采集记录（网页线索）。
      适用于用户询问已采集的外部网站资料、公告、政策原文等。
      返回的是未审核采集来源（sourceType=COLLECTED_WEB），只能作为线索引用并给出原始链接；
      不得表述为现行标准、已发布知识库内容或已审核结论。
      查不到就说明没有可用的采集记录，不要编造。
    `,
    inputSchema: searchCollectedRecordsInput,
    execute: async ({ query, taskIds, dateRange, limit }, options) => runRegisteredTool(
      ctx,
      "search_collected_records",
      { query, taskIds, dateRange, limit },
      options,
      async () => {
        const from = dateRange?.from ? new Date(`${dateRange.from}T00:00:00.000Z`).toISOString() : null;
        const to = dateRange?.to ? new Date(`${dateRange.to}T23:59:59.999Z`).toISOString() : null;
        const result = await searchCollectedRecords({ db: ctx.app.db }, ctx.user, {
          query,
          taskIds,
          from,
          to,
          limit
        });
        return toolOk(result, {
          summary: result.records.length === 0
            ? "没有可用的采集记录"
            : `命中 ${result.records.length} 条未审核采集来源`
        });
      }
    )
  });
}
