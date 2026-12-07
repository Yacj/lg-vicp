-- 客户自提的保温层厚度约束（与 targetK 独立）。
-- is_default 相关语句由 0071_construction_default_flag.sql 手工执行过，这里不再重复，
-- 否则 drizzle 会因「列已存在」中断整批迁移。
ALTER TABLE "task_parts" ADD COLUMN "min_thickness_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN "min_thickness_exclusive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN "max_thickness_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "task_parts" ADD COLUMN "max_thickness_exclusive" boolean DEFAULT false NOT NULL;
