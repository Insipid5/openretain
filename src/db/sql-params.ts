/*
 * Parameters for raw sql`` templates. postgres-js refuses a JS Date inside a raw template
 * ("TypeError: The "string" argument must be of type string... Received an instance of Date"),
 * while PGlite accepts it, so the bug only shows on real Postgres (OpenMargin's /data-health crash).
 * Drizzle's query builder (eq, gte, ...) handles Dates itself; only raw sql`` needs these.
 * forge_check's `sql-date` gate fails a raw template that interpolates a Date-looking value directly.
 */

/** A timestamp parameter for raw SQL: ISO string, cast in SQL with ::timestamptz. */
export function tsParam(d: Date): string {
  return d.toISOString();
}

/** A calendar-day parameter (YYYY-MM-DD) for raw SQL, cast with ::date. */
export function dayParam(d: Date): string {
  return d.toISOString().slice(0, 10);
}
