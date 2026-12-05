ALTER TABLE "customers" ADD COLUMN "last_active_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "usage_trend" double precision;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "health_score" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "signals_at" timestamp with time zone;