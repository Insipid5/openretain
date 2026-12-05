ALTER TABLE "customers" ADD COLUMN "stripe_event_at" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_sync" ADD COLUMN "page_size" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_sync" ADD COLUMN "lean" boolean DEFAULT false NOT NULL;