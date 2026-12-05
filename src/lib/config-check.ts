/** Startup configuration checks. No Node imports, so it can be loaded from instrumentation. */

const truthy = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

/** Minimum length for ADMIN_PASSWORD. */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * Problems that make a production start unsafe. Empty in development and demo mode.
 * Checked at startup (src/instrumentation.ts), which refuses to boot when any are found.
 */
export function productionConfigErrors(e: Record<string, string | undefined> = process.env): string[] {
  const production = e.NODE_ENV === "production";
  const demo = truthy(e.DEMO);
  if (!production || demo) return [];
  const errors: string[] = [];
  if (!e.APP_SECRET) {
    errors.push(
      "APP_SECRET is not set. Generate one with `openssl rand -base64 32`. Without it, stored tokens become unreadable after a redeploy.",
    );
  } else if (e.APP_SECRET.length < 32) {
    errors.push("APP_SECRET is shorter than 32 characters. Generate one with `openssl rand -base64 32`.");
  }
  if (e.ADMIN_PASSWORD && e.ADMIN_PASSWORD.length < MIN_PASSWORD_LENGTH) {
    errors.push(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (e.SETUP_TOKEN && e.SETUP_TOKEN.length < 16) {
    errors.push("SETUP_TOKEN must be at least 16 characters (it creates the owner account). Leave it unset to get a one-time token in the server log.");
  }
  return errors;
}

