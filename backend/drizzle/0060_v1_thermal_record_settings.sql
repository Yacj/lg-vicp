CREATE TABLE "system_thickness_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"system_id" uuid NOT NULL,
	"calculation_mode" varchar(16),
	"application_part" varchar(24),
	"min_thickness_mm" numeric(8, 2),
	"max_thickness_mm" numeric(8, 2),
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
DROP INDEX "thermal_reference_rows_set_scheme_spec_thickness_unique";--> statement-breakpoint
ALTER TABLE "thermal_reference_rows" ADD COLUMN "calculation_mode" varchar(16);--> statement-breakpoint
ALTER TABLE "thermal_reference_rows" ADD COLUMN "recommend_priority" integer;--> statement-breakpoint
ALTER TABLE "thermal_reference_rows" ADD COLUMN "page_label_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_system_id_insulation_systems_id_fk" FOREIGN KEY ("system_id") REFERENCES "public"."insulation_systems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_submitted_by_id_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_rejected_by_id_users_id_fk" FOREIGN KEY ("rejected_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_published_by_id_users_id_fk" FOREIGN KEY ("published_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_thickness_rules" ADD CONSTRAINT "system_thickness_rules_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "system_thickness_rules_scope_unique" ON "system_thickness_rules" USING btree ("system_id",COALESCE("calculation_mode", ''),COALESCE("application_part", ''));--> statement-breakpoint
CREATE INDEX "system_thickness_rules_system_status_idx" ON "system_thickness_rules" USING btree ("system_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "thermal_reference_rows_record_unique" ON "thermal_reference_rows" USING btree ("set_id","scheme_id","product_spec_id","thickness_mm",COALESCE("calculation_mode", ''));--> statement-breakpoint
CREATE INDEX "thermal_reference_rows_priority_idx" ON "thermal_reference_rows" USING btree ("recommend_priority","thickness_mm");