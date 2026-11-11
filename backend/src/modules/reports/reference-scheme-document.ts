import { z } from "zod";

/** 与正式SolutionDocument分离：仅冻结已核验的阅读事实，不具备Final/Confirm或合规证明。 */
export const referenceSchemeDocumentSchema = z.object({
  outputPolicy: z.literal("REFERENCE_SCHEME_V1"),
  title: z.literal("参考方案报告"),
  generatedAt: z.string().datetime(),
  generatedByName: z.string().min(1),
  sourceMessageId: z.string().min(1),
  sourceFingerprint: z.string().min(1),
  sections: z.array(z.object({ heading: z.string().min(1), paragraphs: z.array(z.string()),
    table: z.object({ headers: z.array(z.string()), rows: z.array(z.array(z.string())) }).optional() }).strict()).min(1),
  issues: z.array(z.string()),
  provenance: z.record(z.string(), z.unknown())
}).strict();
export type ReferenceSchemeDocument = z.infer<typeof referenceSchemeDocumentSchema>;
export const REFERENCE_SCHEME_NOTICE = "这是一份参考方案，供沟通和资料核对使用，尚未确认为正式方案。原表数值按来源保留，不代表已经完成工程验算或符合项目标准；施工和正式设计前请由专业人员复核。";
