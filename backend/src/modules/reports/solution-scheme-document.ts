import { z } from "zod"

/**
 * 正式方案报告：客户已经在对话里定好系统、目标 K 和计算口径，选定档位就把条件确认了。
 * 与「参考方案报告」的区别：这份是终态结论，章节必须给出逐层热工推导，且不再声明「尚未确认」。
 */
export const SOLUTION_SCHEME_OUTPUT_POLICY = "SOLUTION_SCHEME_V1" as const

export const solutionSchemeDocumentSchema = z.object({
  outputPolicy: z.literal(SOLUTION_SCHEME_OUTPUT_POLICY),
  /**
   * 名称不再是固定值：按「项目/城市 + 部位 + 体系」规则生成，客户还能自己改。
   * 这里曾写死 z.literal("保温系统方案报告")，改名后 parse 直接抛错，
   * 错误又被上层 catch 吞掉，客户点「出报告」只会再次看到推荐——整整一轮白问。
   */
  title: z.string().trim().min(1).max(60),
  generatedAt: z.string().datetime(),
  generatedByName: z.string().min(1),
  /** 项目/会话标识，便于追溯 */
  conversationId: z.string().min(1),
  sections: z.array(z.object({
    heading: z.string().min(1),
    paragraphs: z.array(z.string()),
    table: z.object({ headers: z.array(z.string()), rows: z.array(z.array(z.string())) }).optional(),
    /**
     * 段落 / 小标题 / 表格按顺序交错输出。
     * 多套体系的传热系数推导要放在同一个章节里，每套一段文字 + 一张逐层表，
     * 光靠单数 table 字段放不下（客户 2026-12-01：分成多个章节看着太麻烦）。
     */
    blocks: z.array(z.discriminatedUnion("type", [
      z.object({ type: z.literal("subheading"), text: z.string().min(1) }).strict(),
      z.object({ type: z.literal("paragraph"), text: z.string() }).strict(),
      z.object({ type: z.literal("table"), headers: z.array(z.string()), rows: z.array(z.array(z.string())) }).strict()
    ])).optional(),
    /**
     * 章节插图（产品体系构造图 / 构造节点图）。
     * 只接受由已冻结图片字节生成的 data URL——Chromium 出 PDF 时全部外网请求被拦截，
     * 外链图片一定加载不出来，所以这里必须内嵌，且不接受 SVG/HTML 以免注入。
     */
    figures: z.array(z.object({
      imageDataUrl: z.string().regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=\r\n]+$/),
      caption: z.string().min(1),
      note: z.string().optional()
    }).strict()).optional()
  }).strict()).min(1),
  issues: z.array(z.string()),
  provenance: z.record(z.string(), z.unknown())
}).strict()

export type SolutionSchemeDocument = z.infer<typeof solutionSchemeDocumentSchema>

export const SOLUTION_SCHEME_NOTICE = "本报告依据客户在对话中确认的工程条件与图集构造数据生成。报告中的传热系数由逐层热阻推导得出，施工图设计与工程实施前请由专业人员结合项目实际复核。"
