CREATE TYPE "public"."application_part" AS ENUM('EXTERNAL_WALL', 'ROOF');--> statement-breakpoint
CREATE TYPE "public"."region_level" AS ENUM('PROVINCE', 'CITY', 'DISTRICT');--> statement-breakpoint
CREATE TYPE "public"."selection_building_type" AS ENUM('RESIDENTIAL', 'PUBLIC');--> statement-breakpoint
CREATE TABLE "climate_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(16) NOT NULL,
	"name" varchar(80) NOT NULL,
	"level_one_name" varchar(80),
	"design_principle" text,
	"basis_document_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"evidence_source" text,
	"evidence_ref" varchar(120),
	"evidence_level" "knowledge_evidence_level",
	"effective_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"status" "md_review_status" DEFAULT 'DRAFT' NOT NULL,
	"submitted_by_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"rejected_by_id" uuid,
	"rejected_at" timestamp with time zone,
	"reject_reason" text,
	"published_by_id" uuid,
	"published_at" timestamp with time zone,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "climate_zones_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "geo_import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(32) NOT NULL,
	"file_id" uuid NOT NULL,
	"template_version" integer DEFAULT 1 NOT NULL,
	"status" "thermal_import_job_status" DEFAULT 'CREATED' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"valid_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"error_summary" text,
	"error_message" text,
	"applied_by_id" uuid,
	"applied_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "region_standard_texts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"region_id" uuid NOT NULL,
	"building_type" "selection_building_type" NOT NULL,
	"standard_text" text NOT NULL,
	"standard_no" varchar(80),
	"note" text,
	"evidence_source" text,
	"evidence_ref" varchar(120),
	"evidence_level" "knowledge_evidence_level",
	"effective_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"status" "md_review_status" DEFAULT 'DRAFT' NOT NULL,
	"submitted_by_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"rejected_by_id" uuid,
	"rejected_at" timestamp with time zone,
	"reject_reason" text,
	"published_by_id" uuid,
	"published_at" timestamp with time zone,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(12) NOT NULL,
	"name" varchar(80) NOT NULL,
	"level" "region_level" DEFAULT 'CITY' NOT NULL,
	"province_code" varchar(12),
	"province_name" varchar(80),
	"parent_code" varchar(12),
	"climate_zone_code" varchar(16),
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mapping_note" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"evidence_source" text,
	"evidence_ref" varchar(120),
	"evidence_level" "knowledge_evidence_level",
	"effective_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"status" "md_review_status" DEFAULT 'DRAFT' NOT NULL,
	"submitted_by_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"rejected_by_id" uuid,
	"rejected_at" timestamp with time zone,
	"reject_reason" text,
	"published_by_id" uuid,
	"published_at" timestamp with time zone,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "thermal_standard_limits_region_basis_version_unique";--> statement-breakpoint
ALTER TABLE "thermal_standard_limits" ADD COLUMN "application_part" varchar(24);--> statement-breakpoint
ALTER TABLE "thermal_standard_limits" ADD COLUMN "building_type" varchar(24);--> statement-breakpoint
ALTER TABLE "thermal_standard_limits" ADD COLUMN "limit_k_exclusive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "thermal_standard_limits" ADD COLUMN "source_page_label" varchar(32);--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_basis_document_id_standard_documents_id_fk" FOREIGN KEY ("basis_document_id") REFERENCES "public"."standard_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_submitted_by_id_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_rejected_by_id_users_id_fk" FOREIGN KEY ("rejected_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_published_by_id_users_id_fk" FOREIGN KEY ("published_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "climate_zones" ADD CONSTRAINT "climate_zones_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_import_jobs" ADD CONSTRAINT "geo_import_jobs_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_import_jobs" ADD CONSTRAINT "geo_import_jobs_applied_by_id_users_id_fk" FOREIGN KEY ("applied_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_import_jobs" ADD CONSTRAINT "geo_import_jobs_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_submitted_by_id_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_rejected_by_id_users_id_fk" FOREIGN KEY ("rejected_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_published_by_id_users_id_fk" FOREIGN KEY ("published_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_standard_texts" ADD CONSTRAINT "region_standard_texts_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_climate_zone_code_climate_zones_code_fk" FOREIGN KEY ("climate_zone_code") REFERENCES "public"."climate_zones"("code") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_submitted_by_id_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_rejected_by_id_users_id_fk" FOREIGN KEY ("rejected_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_published_by_id_users_id_fk" FOREIGN KEY ("published_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "climate_zones_status_sort_idx" ON "climate_zones" USING btree ("status","sort_order");--> statement-breakpoint
CREATE INDEX "geo_import_jobs_kind_status_idx" ON "geo_import_jobs" USING btree ("kind","status");--> statement-breakpoint
CREATE INDEX "geo_import_jobs_file_idx" ON "geo_import_jobs" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "region_standard_texts_region_building_unique" ON "region_standard_texts" USING btree ("region_id","building_type");--> statement-breakpoint
CREATE INDEX "region_standard_texts_status_idx" ON "region_standard_texts" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "regions_code_unique" ON "regions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "regions_province_name_unique" ON "regions" USING btree (COALESCE("province_code", ''),"name");--> statement-breakpoint
CREATE INDEX "regions_name_idx" ON "regions" USING btree ("name");--> statement-breakpoint
CREATE INDEX "regions_status_level_idx" ON "regions" USING btree ("status","level");--> statement-breakpoint
CREATE UNIQUE INDEX "thermal_standard_limits_scope_unique" ON "thermal_standard_limits" USING btree ("region_code","basis_code","version",COALESCE("application_part"::text, ''),COALESCE("building_type"::text, ''));