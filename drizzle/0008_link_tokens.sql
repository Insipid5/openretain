ALTER TABLE "cancel_sessions" ADD COLUMN "link_nonce" text;--> statement-breakpoint
ALTER TABLE "retention_settings" ADD COLUMN "legacy_hashes" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "retention_settings" ADD COLUMN "legacy_hash_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retention_settings" ADD COLUMN "embed_key_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "retention_settings" ADD COLUMN "previous_key_until" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "cancel_sessions_nonce_idx" ON "cancel_sessions" USING btree ("workspace_id","link_nonce");