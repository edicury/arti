CREATE TABLE "board_card_events" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_name" text NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"board_id" text NOT NULL,
	"column" text DEFAULT 'backlog' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"priority" text DEFAULT 'p2' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"claimed_by" text,
	"claimed_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"agent_status" text DEFAULT 'idle' NOT NULL,
	"progress_note" text,
	"input_request" jsonb,
	"linked_artifact_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"external_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"spec_phase_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boards" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner_id" text,
	"folder_id" text,
	"title" text NOT NULL,
	"description" text,
	"spec_artifact_id" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"slug" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "boards_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "board_card_events" ADD CONSTRAINT "board_card_events_card_id_board_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."board_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_cards" ADD CONSTRAINT "board_cards_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_spec_artifact_id_artifacts_id_fk" FOREIGN KEY ("spec_artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_card_events_card_created_idx" ON "board_card_events" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "board_cards_board_column_pos_idx" ON "board_cards" USING btree ("board_id","column","position");--> statement-breakpoint
CREATE INDEX "board_cards_board_spec_phase_idx" ON "board_cards" USING btree ("board_id","spec_phase_id");--> statement-breakpoint
CREATE INDEX "board_cards_column_updated_idx" ON "board_cards" USING btree ("column","updated_at");--> statement-breakpoint
CREATE INDEX "boards_workspace_deleted_updated_idx" ON "boards" USING btree ("workspace_id","deleted_at","updated_at");--> statement-breakpoint
CREATE INDEX "boards_workspace_folder_idx" ON "boards" USING btree ("workspace_id","folder_id");