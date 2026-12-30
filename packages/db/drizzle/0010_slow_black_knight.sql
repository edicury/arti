CREATE TABLE "board_card_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"board_id" text NOT NULL,
	"card_id" text NOT NULL,
	"from_lane_id" text NOT NULL,
	"to_lane_id" text NOT NULL,
	"scope" text DEFAULT 'transition' NOT NULL,
	"decision" text DEFAULT 'approved' NOT NULL,
	"approver_type" text DEFAULT 'human' NOT NULL,
	"approver_id" text,
	"approver_name" text NOT NULL,
	"card_revision" integer DEFAULT 1 NOT NULL,
	"commit_sha" text,
	"evidence" jsonb,
	"stale" boolean DEFAULT false NOT NULL,
	"stale_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "board_cards" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "board_cards" ADD COLUMN "workflow_evidence" jsonb;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "workflow_config" jsonb;--> statement-breakpoint
ALTER TABLE "board_card_approvals" ADD CONSTRAINT "board_card_approvals_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_card_approvals" ADD CONSTRAINT "board_card_approvals_card_id_board_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."board_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_card_approvals_card_created_idx" ON "board_card_approvals" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "board_card_approvals_board_card_stale_idx" ON "board_card_approvals" USING btree ("board_id","card_id","stale");