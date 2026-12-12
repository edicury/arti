CREATE TABLE "artifact_inspections" (
	"id" text PRIMARY KEY NOT NULL,
	"artifact_id" text NOT NULL,
	"version_id" text NOT NULL,
	"viewport" text NOT NULL,
	"status" text NOT NULL,
	"console_errors_count" integer DEFAULT 0 NOT NULL,
	"page_errors_count" integer DEFAULT 0 NOT NULL,
	"blank_render" boolean DEFAULT false NOT NULL,
	"report_json" jsonb NOT NULL,
	"screenshot_storage_key" text,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD COLUMN "thumbnail_storage_key" text;--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD COLUMN "thumbnail_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "artifact_inspections" ADD CONSTRAINT "artifact_inspections_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_inspections" ADD CONSTRAINT "artifact_inspections_version_id_artifact_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."artifact_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifact_inspections_artifact_created_idx" ON "artifact_inspections" USING btree ("artifact_id","created_at");