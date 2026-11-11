CREATE TYPE "public"."region_resolution" AS ENUM('RESOLVED', 'AMBIGUOUS', 'UNVERIFIED');--> statement-breakpoint
CREATE TYPE "public"."selection_task_status" AS ENUM('EDITING', 'CONFIRMED', 'GENERATING', 'GENERATED');--> statement-breakpoint
CREATE TYPE "public"."target_k_comparator" AS ENUM('LTE', 'LT');--> statement-breakpoint
CREATE TYPE "public"."target_k_source" AS ENUM('USER_INPUT', 'STANDARD_DERIVED', 'UNVERIFIED_STANDARD');--> statement-breakpoint
CREATE TYPE "public"."task_part_readiness" AS ENUM('INCOMPLETE', 'READY', 'NO_MATCH', 'INVALIDATED');--> statement-breakpoint
CREATE TABLE "selection_task_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"selection_task_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid,
	"payload" jsonb NOT NULL,
	"comparison_snapshot_id" uuid,
	"confirmed_by" uuid NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "selection_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"region_code" varchar(12),
	"region_name" varchar(120),
	"region_resolution" "region_resolution",
	"building_type" "selection_building_type",
	"comparison_requested" boolean DEFAULT false NOT NULL,
	"comparison_revision" integer DEFAULT 0 NOT NULL,
	"active_part_id" uuid,
	"confirmed_snapshot_id" uuid,
	"status" "selection_task_status" DEFAULT 'EDITING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"application_part" "application_part" NOT NULL,
	"system_scope" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_k" numeric(10, 4),
	"target_k_comparator" "target_k_comparator" DEFAULT 'LTE' NOT NULL,
	"target_k_source" "target_k_source",
	"target_k_needs_recheck" boolean DEFAULT false NOT NULL,
	"standard_limit_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"calculation_mode" varchar(16),
	"solution_state_id" uuid,
	"readiness" "task_part_readiness" DEFAULT 'INCOMPLETE' NOT NULL,
	"invalid_reason" varchar(160),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "solution_states_active_conversation_idx";--> statement-breakpoint
ALTER TABLE "solution_states" ADD COLUMN "task_part_id" uuid;--> statement-breakpoint
ALTER TABLE "selection_task_snapshots" ADD CONSTRAINT "selection_task_snapshots_selection_task_id_selection_tasks_id_fk" FOREIGN KEY ("selection_task_id") REFERENCES "public"."selection_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_task_snapshots" ADD CONSTRAINT "selection_task_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_task_snapshots" ADD CONSTRAINT "selection_task_snapshots_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_tasks" ADD CONSTRAINT "selection_tasks_conversation_id_ai_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_tasks" ADD CONSTRAINT "selection_tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_tasks" ADD CONSTRAINT "selection_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_parts" ADD CONSTRAINT "task_parts_task_id_selection_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."selection_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_parts" ADD CONSTRAINT "task_parts_solution_state_id_solution_states_id_fk" FOREIGN KEY ("solution_state_id") REFERENCES "public"."solution_states"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "selection_task_snapshots_revision_unique" ON "selection_task_snapshots" USING btree ("selection_task_id","revision");--> statement-breakpoint
CREATE INDEX "selection_task_snapshots_user_created_idx" ON "selection_task_snapshots" USING btree ("user_id","confirmed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "selection_tasks_active_conversation_unique" ON "selection_tasks" USING btree ("conversation_id") WHERE "selection_tasks"."active" = true;--> statement-breakpoint
CREATE INDEX "selection_tasks_user_status_idx" ON "selection_tasks" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "selection_tasks_project_idx" ON "selection_tasks" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_parts_task_part_unique" ON "task_parts" USING btree ("task_id","application_part");--> statement-breakpoint
CREATE INDEX "task_parts_solution_state_idx" ON "task_parts" USING btree ("solution_state_id");--> statement-breakpoint
ALTER TABLE "solution_states" ADD CONSTRAINT "solution_states_task_part_id_task_parts_id_fk" FOREIGN KEY ("task_part_id") REFERENCES "public"."task_parts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "solution_states_active_part_idx" ON "solution_states" USING btree ("conversation_id","task_part_id") WHERE "solution_states"."active" = true AND "solution_states"."task_part_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "solution_states_task_part_idx" ON "solution_states" USING btree ("task_part_id");--> statement-breakpoint
CREATE UNIQUE INDEX "solution_states_active_conversation_idx" ON "solution_states" USING btree ("conversation_id") WHERE "solution_states"."active" = true AND "solution_states"."task_part_id" IS NULL;--> statement-breakpoint
-- 汇总确认快照与部位快照同等不可变：改条件只能新增 revision，不得回写历史（复用 0054 已建函数）。
CREATE TRIGGER "selection_task_snapshots_immutable" BEFORE UPDATE OR DELETE ON "selection_task_snapshots"
FOR EACH ROW EXECUTE FUNCTION "reject_solution_snapshot_mutation"();
