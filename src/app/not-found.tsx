import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Not found" };

/** 404 for every route: a torn-off slip that says so. */
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-5 py-10">
      <div className="panel w-full max-w-[460px] px-7 pt-8 pb-7 text-center">
        <p className="text-muted label">Error 404</p>
        <p aria-hidden className="mt-3 text-[88px] leading-none text-ink display">404</p>
        <h1 className="mt-3 text-[26px] leading-tight text-ink display">This page is not here</h1>
        <p className="mt-2 text-[14px] text-muted">The link may be old, or the flow or customer was deleted.</p>
        <Button asChild className="mt-6">
          <Link href="/">Back to the Overview</Link>
        </Button>
      </div>
    </main>
  );
}
