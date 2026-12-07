-- 默认构造标记（幂等补齐：兼容已手工执行过 0071_construction_default_flag.sql 的现网库，同时确保新库/隔离 UAT 不漏列）
ALTER TABLE "construction_schemes" ADD COLUMN IF NOT EXISTS "is_default" boolean NOT NULL DEFAULT false;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "construction_schemes_system_default_idx" ON "construction_schemes" ("system_id", "is_default");--> statement-breakpoint
-- 客户自提的保温层厚度约束（与 targetK 独立）。
ALTER TABLE "task_parts" ADD COLUMN IF NOT EXISTS "min_thickness_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN IF NOT EXISTS "min_thickness_exclusive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN IF NOT EXISTS "max_thickness_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN IF NOT EXISTS "max_thickness_exclusive" boolean DEFAULT false NOT NULL;
