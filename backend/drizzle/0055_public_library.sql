CREATE TYPE "public"."public_library_status" AS ENUM('DRAFT', 'PUBLISHED', 'UNPUBLISHED');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'PUBLIC_LIBRARY';--> statement-breakpoint
CREATE TABLE "public_library_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(80) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "public_library_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" varchar(255) NOT NULL,
	"category_id" uuid,
	"summary" text,
	"file_id" uuid NOT NULL,
	"cover_file_id" uuid,
	"region" varchar(80),
	"year" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" "public_library_status" DEFAULT 'DRAFT' NOT NULL,
	"published_at" timestamp with time zone,
	"unpublished_at" timestamp with time zone,
	"uploader_id" uuid,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_category_id_public_library_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."public_library_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_library_documents" ADD CONSTRAINT "public_library_documents_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "public_library_categories_code_unique" ON "public_library_categories" USING btree ("code");--> statement-breakpoint
CREATE INDEX "public_library_categories_enabled_sort_idx" ON "public_library_categories" USING btree ("enabled","sort_order");--> statement-breakpoint
CREATE INDEX "public_library_documents_status_sort_idx" ON "public_library_documents" USING btree ("status","sort_order","created_at");--> statement-breakpoint
CREATE INDEX "public_library_documents_category_idx" ON "public_library_documents" USING btree ("category_id","status");--> statement-breakpoint
CREATE INDEX "public_library_documents_file_idx" ON "public_library_documents" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "public_library_documents_deleted_idx" ON "public_library_documents" USING btree ("deleted_at");