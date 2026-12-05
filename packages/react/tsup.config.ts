import { defineConfig } from "tsup";

const shared = { format: ["esm", "cjs"] as ("esm" | "cjs")[], dts: true, target: "es2020", external: ["react", "react/jsx-runtime"] };

export default defineConfig([
  // The hook and the button run in the browser: marked as a client module for the Next.js app router.
  { ...shared, entry: { index: "src/index.ts" }, clean: false, banner: { js: '"use client";' } },
  // Signing the customer id needs the workspace secret, so it stays on your server.
  { ...shared, entry: { server: "src/server.ts" }, clean: false, platform: "node" },
]);
