ALTER TABLE "knowledge_documents" ADD COLUMN "calculation_mode" varchar(16);--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD COLUMN "recommend_priority" integer;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_calculation_mode_check" CHECK ("calculation_mode" IS NULL OR "calculation_mode" IN ('EQUIVALENT', 'LAYERED'));--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_recommend_priority_check" CHECK ("recommend_priority" IS NULL OR "recommend_priority" >= 0);
-- 回滚（只在隔离库、确认没有需要保留的配置时手工执行，不要放进 journal）：
-- ALTER TABLE "knowledge_documents" DROP CONSTRAINT "knowledge_documents_recommend_priority_check";
-- ALTER TABLE "knowledge_documents" DROP CONSTRAINT "knowledge_documents_calculation_mode_check";
-- ALTER TABLE "knowledge_documents" DROP COLUMN "recommend_priority";
-- ALTER TABLE "knowledge_documents" DROP COLUMN "calculation_mode";
