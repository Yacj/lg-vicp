CREATE TYPE "public"."catalog_lambda_mode" AS ENUM('SINGLE', 'MAX', 'RANGE');--> statement-breakpoint
CREATE TYPE "public"."catalog_product_category" AS ENUM('VICP', 'TRADITIONAL', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."catalog_product_record_type" AS ENUM('PRODUCT', 'MATERIAL_REFERENCE');--> statement-breakpoint
CREATE TABLE "catalog_product_thickness_specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"thickness_mm" numeric(8, 2) NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" "catalog_product_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "product_category" "catalog_product_category" DEFAULT 'OTHER' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "record_type" "catalog_product_record_type" DEFAULT 'PRODUCT' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "lambda_mode" "catalog_lambda_mode" DEFAULT 'SINGLE' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "lambda_max" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "combustion_grade_code" varchar(16);--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "combustion_grade_standard" varchar(80);--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "source_text" text;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "source_document_id" uuid;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "publish_status" "md_review_status" DEFAULT 'PUBLISHED' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "recommendable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "comparable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD COLUMN "needs_classification" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_product_thickness_specs" ADD CONSTRAINT "catalog_product_thickness_specs_product_id_catalog_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."catalog_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_product_thickness_unique" ON "catalog_product_thickness_specs" USING btree ("product_id","thickness_mm");--> statement-breakpoint
CREATE INDEX "catalog_product_thickness_product_sort_idx" ON "catalog_product_thickness_specs" USING btree ("product_id","sort_order");--> statement-breakpoint
ALTER TABLE "catalog_products" ADD CONSTRAINT "catalog_products_source_document_id_knowledge_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_products_publish_category_idx" ON "catalog_products" USING btree ("publish_status","product_category");--> statement-breakpoint
-- 回填①：历史 status 只有 ACTIVE/DISABLED，按机械映射写入发布态，否则下面的 CHECK 会因历史 DISABLED 行而失败。
UPDATE "catalog_products" SET "publish_status" = CASE WHEN "status" = 'ACTIVE' THEN 'PUBLISHED'::"md_review_status" ELSE 'DISABLED'::"md_review_status" END;--> statement-breakpoint
-- 回填②：历史产品没有分类依据，统一标记待人工核定；不自动猜成 VICP 或传统材料。
UPDATE "catalog_products" SET "needs_classification" = true;--> statement-breakpoint
-- 回填③：把 thickness_options_mm 数组展平为逐厚度明细（去重，避免与唯一索引冲突）。
INSERT INTO "catalog_product_thickness_specs" ("product_id","thickness_mm","sort_order")
SELECT p."id", t.value::numeric, (t.ord - 1)::int
FROM "catalog_products" p
CROSS JOIN LATERAL jsonb_array_elements_text(p."thickness_options_mm") WITH ORDINALITY AS t(value, ord)
WHERE t.value ~ '^[0-9]+(\.[0-9]+)?$'
ON CONFLICT ("product_id","thickness_mm") DO NOTHING;--> statement-breakpoint
ALTER TABLE "catalog_products" ADD CONSTRAINT "catalog_products_publish_status_sync" CHECK (("catalog_products"."publish_status" = 'PUBLISHED') = ("catalog_products"."status" = 'ACTIVE'));--> statement-breakpoint
ALTER TABLE "catalog_products" ADD CONSTRAINT "catalog_products_lambda_shape" CHECK (("catalog_products"."lambda_mode" = 'SINGLE' AND "catalog_products"."lambda_max" IS NULL)
        OR ("catalog_products"."lambda_mode" = 'MAX' AND "catalog_products"."lambda_max" IS NOT NULL AND "catalog_products"."lambda_max" = "catalog_products"."thermal_conductivity")
        OR ("catalog_products"."lambda_mode" = 'RANGE' AND "catalog_products"."lambda_max" IS NOT NULL AND "catalog_products"."thermal_conductivity" IS NOT NULL AND "catalog_products"."lambda_max" >= "catalog_products"."thermal_conductivity"));