ALTER TABLE "cancel_sessions" ADD COLUMN "holdout" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "holdout" boolean DEFAULT false NOT NULL;