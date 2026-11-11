CREATE TYPE "public"."region_lifecycle" AS ENUM('ACTIVE', 'RENAMED', 'MERGED');--> statement-breakpoint
CREATE TABLE "region_code_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"old_code" varchar(64) NOT NULL,
	"new_code" varchar(64) NOT NULL,
	"reason" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "regions" ALTER COLUMN "code" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "selection_tasks" ALTER COLUMN "region_code" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "standard_applicability" ALTER COLUMN "region_code" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "thermal_standard_limits" ALTER COLUMN "region_code" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "region_code" varchar(64);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "building_type_code" "selection_building_type";--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "national_code" varchar(12);--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "source_no" integer;--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "short_name" varchar(80);--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "zone_level_one" varchar(40);--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "zone_level_two" varchar(40);--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "lifecycle" "region_lifecycle" DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "regions" ADD COLUMN "superseded_by_code" varchar(64);--> statement-breakpoint
ALTER TABLE "region_code_redirects" ADD CONSTRAINT "region_code_redirects_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "region_code_redirects_old_unique" ON "region_code_redirects" USING btree ("old_code");--> statement-breakpoint
CREATE INDEX "region_code_redirects_new_idx" ON "region_code_redirects" USING btree ("new_code");--> statement-breakpoint
CREATE INDEX "projects_region_code_idx" ON "projects" USING btree ("region_code");--> statement-breakpoint
CREATE UNIQUE INDEX "regions_source_no_unique" ON "regions" USING btree ("source_no") WHERE "regions"."source_no" IS NOT NULL;--> statement-breakpoint
-- 地区编码治理视图：列出无法解析到 regions.code 的历史值，只用于人工映射，禁止脚本批量猜改。
CREATE OR REPLACE VIEW "v_region_orphan_codes" AS
SELECT 'projects'::text AS source_table, p."region"::text AS raw_value, count(*)::integer AS row_count
FROM "projects" p
WHERE p."region" IS NOT NULL AND btrim(p."region") <> '' AND p."region_code" IS NULL AND p."deleted_at" IS NULL
GROUP BY p."region"
UNION ALL
SELECT 'thermal_standard_limits'::text, l."region_code"::text, count(*)::integer
FROM "thermal_standard_limits" l
WHERE l."region_code" IS NOT NULL AND l."region_code" NOT IN (SELECT r."code" FROM "regions" r)
GROUP BY l."region_code"
UNION ALL
SELECT 'standard_applicability'::text, a."region_code"::text, count(*)::integer
FROM "standard_applicability" a
WHERE a."region_code" IS NOT NULL AND a."region_code" NOT IN (SELECT r."code" FROM "regions" r)
GROUP BY a."region_code";
