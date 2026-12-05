import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const dev = process.env.NODE_ENV !== "production";

/**
 * Version-skew protection, part 1 (OpenMargin: a white page after every deploy while a form was open).
 * One id per build, read at build time: Next tags assets and router requests with it, so navigation from a
 * tab of an older build becomes a hard reload. Railway passes RAILWAY_GIT_COMMIT_SHA (declared as ARG in the
 * Dockerfile). Part 2, a stale server action, is caught by src/components/update-reload.tsx.
 */
const deploymentId =
  process.env.NEXT_DEPLOYMENT_ID || process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RAILWAY_DEPLOYMENT_ID || process.env.SOURCE_COMMIT || undefined;

const config: NextConfig = {
  deploymentId,
  // Standalone output is for the Docker image only (STANDALONE=1 in the Dockerfile); `npm start` uses `next start`.
  output: process.env.STANDALONE === "1" ? "standalone" : undefined,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  async headers() {
    return [
      // Everything except the customer-facing cancel flow, embed.js and the payment banner: never framed.
      { source: "/((?!flow/|u/done|embed\\.js|api/banner).*)", headers: securityHeaders(dev) },
      { source: "/embed.js", headers: securityHeaders(dev, true) },
      { source: "/flow/:path*", headers: securityHeaders(dev, true) },
      { source: "/u/done", headers: securityHeaders(dev, true) },
      // The payment banner is fetched by your app's pages, on another origin.
      { source: "/api/banner", headers: securityHeaders(dev, true) },
    ];
  },
};

export default config;
