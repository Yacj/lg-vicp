ALTER TABLE "thermal_reference_sets" ADD COLUMN "calculation_mode" varchar(16);--> statement-breakpoint
ALTER TABLE "thermal_reference_sets" ADD COLUMN "recommend_priority" integer;--> statement-breakpoint
ALTER TABLE "thermal_reference_sets" ADD CONSTRAINT "thermal_reference_sets_calculation_mode_check" CHECK ("calculation_mode" IS NULL OR "calculation_mode" IN ('EQUIVALENT', 'LAYERED'));--> statement-breakpoint
ALTER TABLE "thermal_reference_sets" ADD CONSTRAINT "thermal_reference_sets_recommend_priority_check" CHECK ("recommend_priority" IS NULL OR "recommend_priority" >= 0);
-- 说明：knowledge_documents 的两列由 0066 负责，users 的两列由 0065 负责；
-- 本迁移只补参考集（= 每张知识库选用表）的文档级配置。
-- 回滚（隔离库手工执行，不入 journal）：
-- ALTER TABLE "thermal_reference_sets" DROP CONSTRAINT "thermal_reference_sets_recommend_priority_check";
-- ALTER TABLE "thermal_reference_sets" DROP CONSTRAINT "thermal_reference_sets_calculation_mode_check";
-- ALTER TABLE "thermal_reference_sets" DROP COLUMN "recommend_priority";
-- ALTER TABLE "thermal_reference_sets" DROP COLUMN "calculation_mode";
