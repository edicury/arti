ALTER TABLE "artifacts" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "published_version_id" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "fork_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_slug_unique" UNIQUE("slug");