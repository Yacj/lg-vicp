CREATE TYPE "public"."collection_record_review_status" AS ENUM('UNREVIEWED', 'REVIEWED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."collection_record_run_status" AS ENUM('SUCCESS', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."collection_source_kind" AS ENUM('FILE', 'SITE');--> statement-breakpoint
CREATE TYPE "public"."collection_visibility" AS ENUM('PRIVATE', 'B_ADMIN', 'AUTHENTICATED');--> statement-breakpoint
ALTER TYPE "public"."collection_run_status" ADD VALUE 'PARTIAL' BEFORE 'FAILED';--> statement-breakpoint
ALTER TYPE "public"."collection_task_status" ADD VALUE 'PARTIAL' BEFORE 'FAILED';--> statement-breakpoint
ALTER TYPE "public"."collection_task_status" ADD VALUE 'CANCELLED';--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "content_text" text;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "content_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "run_status" "collection_record_run_status" DEFAULT 'SUCCESS' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "http_status" integer;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "review_status" "collection_record_review_status" DEFAULT 'UNREVIEWED' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_records" ADD COLUMN "visibility" "collection_visibility" DEFAULT 'PRIVATE' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "current_url" text;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "discovered_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "processed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "success_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "failed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "limits_json" jsonb;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "cancel_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "collection_runs" ADD COLUMN "retry_of_run_id" uuid;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "kind" "collection_source_kind" DEFAULT 'FILE' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "skill_markdown" text;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "remark" text;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "ai_query_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "visibility" "collection_visibility" DEFAULT 'PRIVATE' NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_sources" ADD COLUMN "limits_json" jsonb;--> statement-breakpoint
CREATE INDEX "collection_records_task_collected_idx" ON "collection_records" USING btree ("task_id","collected_at");--> statement-breakpoint
CREATE INDEX "collection_records_content_hash_idx" ON "collection_records" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "collection_runs_task_started_idx" ON "collection_runs" USING btree ("task_id","started_at");--> statement-breakpoint
CREATE INDEX "collection_sources_kind_idx" ON "collection_sources" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "collection_tasks_source_created_idx" ON "collection_tasks" USING btree ("source_id","created_at");