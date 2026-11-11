CREATE TABLE "selection_comparison_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"selection_task_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"requested" boolean NOT NULL,
	"source" varchar(24) DEFAULT 'USER_REQUESTED' NOT NULL,
	"rows" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"baseline" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"disclaimer" text NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "selection_task_snapshot_id" uuid;--> statement-breakpoint
ALTER TABLE "selection_comparison_snapshots" ADD CONSTRAINT "selection_comparison_snapshots_selection_task_id_selection_tasks_id_fk" FOREIGN KEY ("selection_task_id") REFERENCES "public"."selection_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_comparison_snapshots" ADD CONSTRAINT "selection_comparison_snapshots_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "selection_comparison_snapshots_revision_unique" ON "selection_comparison_snapshots" USING btree ("selection_task_id","revision");--> statement-breakpoint
CREATE INDEX "selection_comparison_snapshots_task_idx" ON "selection_comparison_snapshots" USING btree ("selection_task_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_selection_task_snapshot_id_selection_task_snapshots_id_fk" FOREIGN KEY ("selection_task_snapshot_id") REFERENCES "public"."selection_task_snapshots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reports_selection_snapshot_idx" ON "reports" USING btree ("selection_task_snapshot_id");--> statement-breakpoint
-- 对比快照同样不可变：撤销/更换对比对象只能新增 revision
CREATE TRIGGER "selection_comparison_snapshots_immutable" BEFORE UPDATE OR DELETE ON "selection_comparison_snapshots"
FOR EACH ROW EXECUTE FUNCTION "reject_solution_snapshot_mutation"();
