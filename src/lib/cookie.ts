/**
 * Whether the session cookie gets the Secure flag. COOKIE_SECURE wins when set;
 * otherwise it follows the request: on for HTTPS (directly, or X-Forwarded-Proto:
 * https from a reverse proxy), off for plain HTTP such as http://nas.lan:3000,
 * where browsers would silently drop a Secure cookie.
 */
export function cookieSecure(forwardedProto: string | null, setting: string | undefined = process.env.COOKIE_SECURE): boolean {
  if (setting) return setting === "true";
  return (forwardedProto ?? "http").split(",")[0]!.trim().toLowerCase() === "https";
}
