CREATE TABLE "webhook_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"type" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_status" integer,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"claimed_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "link_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "card_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "recovered_by" text;--> statement-breakpoint
ALTER TABLE "failed_payments" ADD COLUMN "recovery_evidence" text;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_ws_created_idx" ON "webhook_deliveries" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
-- Recoveries recorded before 0.3.0: OpenRetain's only when the customer opened an update-card link or added a card while the invoice was open.
UPDATE "failed_payments" fp SET "recovered_by" = CASE WHEN EXISTS (SELECT 1 FROM "events" e WHERE e."customer_id" = fp."customer_id" AND e."type" IN ('update_card_opened', 'card_updated') AND e."at" >= fp."failed_at" AND e."at" <= coalesce(fp."resolved_at", now())) THEN 'openretain' ELSE 'stripe_retry' END, "recovery_evidence" = 'Recorded before attribution (0.3.0): judged from the customer timeline' WHERE fp."status" = 'recovered' AND fp."recovered_by" IS NULL;
