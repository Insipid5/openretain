-- Tokens that exist before scopes keep what they could do: aggregate metrics and customer-level reads.
ALTER TABLE "api_tokens" ADD COLUMN "scopes" text DEFAULT 'metrics:read,customers:read' NOT NULL;--> statement-breakpoint
-- New tokens: aggregate metrics only, unless more is chosen when they are made.
ALTER TABLE "api_tokens" ALTER COLUMN "scopes" SET DEFAULT 'metrics:read';
