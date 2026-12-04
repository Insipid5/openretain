"use client";

import { UpdateReload } from "@/components/update-reload";

/** Replaces the root layout when it fails, so it brings its own <html> and <body>. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <UpdateReload {...props} />
      </body>
    </html>
  );
}
