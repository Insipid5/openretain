import { Download } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { Range } from "@/lib/range";
import { DateRangePicker } from "./date-range-picker";

/**
 * The top of every page: a big display-font title, one sentence on what the page shows, and on report
 * pages the date range picker and an Export CSV link for the page's table.
 */
export function PageHeader({
  title,
  description,
  range,
  exportHref,
  actions,
  back,
}: {
  title: string;
  description?: ReactNode;
  range?: Range;
  exportHref?: string;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <div className="mb-7">
      {back ? (
        <p className="mb-3">
          <Link href={back.href} className="inline-flex items-center gap-1 rounded text-[13px] text-muted hover:text-fg">
            <span aria-hidden>←</span> {back.label}
          </Link>
        </p>
      ) : null}
      <div className="grid gap-x-8 gap-y-4 xl:grid-cols-[minmax(28rem,1fr)_auto] xl:items-end">
        <div className="min-w-0">
          <h1 className="text-[34px] leading-[1.04] text-ink display sm:text-[44px]">{title}</h1>
          {description ? <p className="mt-2 max-w-[72ch] text-[14px] leading-snug text-muted">{description}</p> : null}
        </div>
        {range || exportHref || actions ? (
          <div className="flex flex-wrap items-center justify-start gap-2.5 xl:justify-end">
            {range ? (
              <Suspense>
                <DateRangePicker from={range.fromDay} to={range.toDay} preset={range.preset} today={new Date().toISOString().slice(0, 10)} />
              </Suspense>
            ) : null}
            {actions}
            {exportHref ? (
              <Button asChild variant="quiet" size="md">
                <a href={exportHref} download>
                  <Download aria-hidden />
                  Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
