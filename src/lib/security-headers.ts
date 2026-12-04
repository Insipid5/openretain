/**
 * HTTP security headers for every response (wired up in next.config.ts).
 *
 * Next.js renders inline scripts (theme bootstrap, RSC payload), so script-src needs
 * 'unsafe-inline'; no user-supplied HTML is ever rendered, and everything else is
 * locked to this origin.
 */
export function contentSecurityPolicy(dev: boolean, frameable = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    // The customer-facing cancel flow is shown inside your app by embed.js, so it may be framed by any site.
    // It holds no admin data: the session id in its URL is its only credential.
    frameable ? "frame-ancestors *" : "frame-ancestors 'none'",
    "frame-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function securityHeaders(dev: boolean, frameable = false): { key: string; value: string }[] {
  const headers = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev, frameable) },
    ...(frameable ? [] : [{ key: "X-Frame-Options", value: "DENY" }]),
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // The cancel page and embed.js are loaded by your customers' app, on another origin.
    { key: "Cross-Origin-Resource-Policy", value: frameable ? "cross-origin" : "same-origin" },
    { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  ];
  // Browsers ignore HSTS on plain http, so an install on http://nas.lan:3000 is unaffected.
  if (!dev) headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  return headers;
}
