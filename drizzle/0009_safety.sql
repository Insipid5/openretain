ALTER TABLE "cancel_sessions" ADD COLUMN "shadow" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "retention_settings" ADD COLUMN "safety" jsonb DEFAULT '{}'::jsonb NOT NULL;