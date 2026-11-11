ALTER TABLE "users" ADD COLUMN "business_identity" varchar(16);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "company_name" varchar(160);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_business_identity_check" CHECK ("business_identity" IS NULL OR "business_identity" IN ('GENERAL', 'DESIGNER'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_designer_company_check" CHECK ("business_identity" IS DISTINCT FROM 'DESIGNER' OR ("company_name" IS NOT NULL AND btrim("company_name") <> ''));
-- 回滚（只在隔离库、确认没有设计师资料需要保留时手工执行，不要放进 journal）：
-- ALTER TABLE "users" DROP CONSTRAINT "users_designer_company_check";
-- ALTER TABLE "users" DROP CONSTRAINT "users_business_identity_check";
-- ALTER TABLE "users" DROP COLUMN "company_name";
-- ALTER TABLE "users" DROP COLUMN "business_identity";
