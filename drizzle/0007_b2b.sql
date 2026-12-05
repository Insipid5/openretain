ALTER TABLE "cancel_sessions" ADD COLUMN "subscription_schedule_id" text;--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "collection_method" text;