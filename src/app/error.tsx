"use client";

import { UpdateReload } from "@/components/update-reload";

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <UpdateReload {...props} />;
}
