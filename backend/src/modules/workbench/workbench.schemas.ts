import { z } from "zod";

/**
 * 工作台（B 端首页）契约。
 *
 * 设计约束（改动前必读）：
 * 1. 无权限的板块一律返回 null，**不允许整请求 403** —— 工作台是聚合视图，
 *    缺一个模块权限不应该让整页白屏；前端对 null 的处理是「不渲染该区块」。
 * 2. `null` 只表示「未提供（无权限 / 本次计算失败）」，真实零必须返回 0。
 * 3. 请求失败的分区 key 汇总到 `unavailable`，前端据此显示「部分数据不可用」提示。
 * 4. 所有展示文案（报告类型、审计动作、目标类型、热工模式）由**后端翻译后下发**，
 *    前端不再对编码做猜测式映射。
 */

const single = (data: z.ZodType) => z.object({
  success: z.boolean(),
  data,
  requestId: z.string()
});

// ---------------------------------------------------------------- 首屏总览

export const workbenchActivityKindSchema = z.enum(["PROJECT", "REPORT", "AUDIT"]);

/** 统一动态条目：项目 / 报告 / 审计三路合并成一条时间轴 */
export const workbenchActivityDto = z.object({
  id: z.uuid(),
  kind: workbenchActivityKindSchema,
  title: z.string(),
  subtitle: z.string().nullable(),
  actorName: z.string().nullable(),
  createdAt: z.date(),
  /** 可跳转路由；审计类为 null（不提供逐条跳转） */
  route: z.string().nullable()
});

export const workbenchOverviewDto = z.object({
  generatedAt: z.date(),
  /** 口径自述，供页面说明统计范围 */
  scope: z.object({
    mode: z.enum(["PLATFORM", "SELF"]),
    label: z.string()
  }),
  /** 本次请求生效的权限码快照，前端据此做二次校验 */
  permissions: z.array(z.string()),
  metrics: z.object({
    /** AI 对话总数 + Token 消耗（同一权限域） */
    ai: z.object({
      conversations: z.number(),
      /** 近 7 日新增会话，用于副文案 */
      conversations7d: z.number(),
      tokensInput: z.number(),
      tokensOutput: z.number()
    }).nullable(),
    projects: z.object({
      total: z.number(),
      public: z.number(),
      private: z.number(),
      department: z.number()
    }).nullable(),
    reports: z.object({
      total: z.number(),
      pendingReview: z.number(),
      failed: z.number()
    }).nullable()
  }),
  recent: z.object({
    /** 统一时间轴条目，按时间倒序已排序；null = 三路都无权限 */
    items: z.array(workbenchActivityDto).nullable()
  }),
  /** 请求失败/异常导致缺失的分区 key（不含无权限），例如 metrics.ai */
  unavailable: z.array(z.string())
});

export const WORKBENCH_OVERVIEW_RESPONSE = single(workbenchOverviewDto);

// ---------------------------------------------------------------- 洞察（三块图表）

export const workbenchInsightsQuerySchema = z.object({
  days: z.coerce.number().int().refine(value => value === 7 || value === 30, {
    message: "days 只支持 7 或 30"
  }).default(30)
});

export const workbenchAiUsagePointDto = z.object({
  /** YYYY-MM-DD（Asia/Shanghai 分桶） */
  date: z.string(),
  /** 当日新增会话数 */
  conversations: z.number(),
  /** 当日 AI 回答条数（role=ASSISTANT） */
  answers: z.number()
});

export const workbenchInsightsDto = z.object({
  days: z.number().int(),
  aiUsage: z.object({
    items: z.array(workbenchAiUsagePointDto),
    totals: z.object({
      conversations: z.number(),
      answers: z.number()
    })
  }).nullable(),
  searchHeat: z.object({
    total: z.number(),
    /** 0~1，零结果查询占比 */
    zeroResultRate: z.number(),
    top: z.array(z.object({
      query: z.string(),
      count: z.number()
    }))
  }).nullable(),
  thermal: z.object({
    total: z.number(),
    /** 0~1；没有可判定合规的记录时为 null（不是 0） */
    compliantRate: z.number().nullable(),
    byMode: z.array(z.object({
      mode: z.string(),
      label: z.string(),
      count: z.number()
    }))
  }).nullable(),
  unavailable: z.array(z.string())
});

export const WORKBENCH_INSIGHTS_RESPONSE = single(workbenchInsightsDto);
