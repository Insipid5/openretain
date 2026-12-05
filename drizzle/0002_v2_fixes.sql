CREATE TABLE "stripe_sync" (
	"workspace_id" integer PRIMARY KEY NOT NULL,
	"cursor" text,
	"claim_id" text,
	"claimed_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"last_full_at" timestamp with time zone,
	"requested_at" timestamp with time zone,
	"customers_synced" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
ALTER TABLE "cancel_sessions" ADD COLUMN "kept_share" double precision;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "winback_coupon_id" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "marketing_opt_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "ended_subscription_id" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "stripe_state_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stripe_events" ADD COLUMN "event_created_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stripe_events" ADD COLUMN "customer_ref" text;--> statement-breakpoint
ALTER TABLE "stripe_sync" ADD CONSTRAINT "stripe_sync_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;