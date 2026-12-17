ALTER TABLE "board_cards" ADD COLUMN "blocked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "board_cards" ADD COLUMN "blocked_reason" text;--> statement-breakpoint
ALTER TABLE "board_cards" ADD COLUMN "blocked_by_card_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;