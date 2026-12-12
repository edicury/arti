CREATE TABLE "artifact_stream_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"artifact_id" text NOT NULL,
	"created_by" text,
	"status" text DEFAULT 'active' NOT NULL,
	"base_version_id" text,
	"result_version_id" text,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "artifact_stream_sessions" ADD CONSTRAINT "artifact_stream_sessions_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifact_stream_sessions_artifact_status_idx" ON "artifact_stream_sessions" USING btree ("artifact_id","status");