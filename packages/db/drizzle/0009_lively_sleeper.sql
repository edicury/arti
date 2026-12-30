CREATE TABLE "board_card_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"blob_sha256" char(64) NOT NULL,
	"filename" text NOT NULL,
	"detected_mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"client_idempotency_key" text
);
--> statement-breakpoint
ALTER TABLE "board_card_attachments" ADD CONSTRAINT "board_card_attachments_card_id_board_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."board_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_card_attachments" ADD CONSTRAINT "board_card_attachments_blob_sha256_blobs_sha256_fk" FOREIGN KEY ("blob_sha256") REFERENCES "public"."blobs"("sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_card_attachments_card_deleted_created_idx" ON "board_card_attachments" USING btree ("card_id","deleted_at","created_at");--> statement-breakpoint
CREATE INDEX "board_card_attachments_blob_sha256_idx" ON "board_card_attachments" USING btree ("blob_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "board_card_attachments_card_idempotency_uidx" ON "board_card_attachments" USING btree ("card_id","client_idempotency_key") WHERE "board_card_attachments"."client_idempotency_key" IS NOT NULL AND "board_card_attachments"."deleted_at" IS NULL;