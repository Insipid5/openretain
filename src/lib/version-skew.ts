import { brand } from "@/config/brand";

/*
 * A browser tab from an older deployment talks to a newer server (or the other way round): server
 * actions and router state no longer match. Detect those errors and reload once, instead of a white page.
 */

const PATTERNS = [
  // What the browser actually gets (Next 15.5+/16): the server answers "x-nextjs-action-not-found: 1"
  // and the client throws UnrecognizedActionError('Server Action "<id>" was not found on the server.').
  /UnrecognizedActionError/,
  /Server Action "[^"]*" was not found on the server/i,
  /failed-to-find-server-action/i,
  // The server log line, and older Next versions.
  /Failed to find Server Action/i,
  /Server action not found/i,
  /older or newer deployment/i,
  /router state header/i,
  /ChunkLoadError/i,
  /Loading (CSS )?chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /An unexpected response was received from the server/i,
];

export function isVersionSkewError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message} ${(err as { digest?: string }).digest ?? ""}` : String(err ?? "");
  return PATTERNS.some((p) => p.test(text));
}

export const RELOAD_KEY = `${brand.slug}-skew-reload`;
/** A reload is allowed once per minute, so a real, lasting error cannot cause a reload loop. */
export function shouldReload(lastReloadAt: number | null, now = Date.now()): boolean {
  return lastReloadAt === null || !Number.isFinite(lastReloadAt) || now - lastReloadAt > 60_000;
}
