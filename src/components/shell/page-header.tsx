import { ArrowUpRight, Download, Eye } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { brand } from "@/config/brand";
import { getViewer } from "@/lib/auth";
import type { Range } from "@/lib/range";
import { DateRangePicker } from "./date-range-picker";

/**
 * One slim line under the header of pages with forms, for whoever cannot save them: the public demo
 * ("Deploy your own copy") or a viewer. Forms then show no save buttons at all.
 */
export function ReadOnlyBanner({ demo }: { demo: boolean }) {
  return (
    <div role="note" data-testid="read-only-banner" className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] items-center sm:grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 rounded-[var(--radius-control)] border border-border bg-surface-2/70 px-3.5 py-2 text-[13px] text-fg-2">
      <Eye className="size-4 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">
        {demo ? "Read-only demo with generated data: you can look at every setting, saving is switched off." : "Your role is Viewer: you can see every setting but not change it. Ask an owner or admin."}
      </span>
      {demo ? (
        <a href={brand.repo} target="_blank" rel="noreferrer" className="col-start-2 inline-flex items-center gap-1 justify-self-start font-medium whitespace-nowrap text-fg underline sm:col-start-3 sm:row-start-1 decoration-border-strong underline-offset-[3px] hover:decoration-current">
          Deploy your own copy <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      ) : null}
    </div>
  );
}

/**
 * The top of every page: a big display-font title, one sentence on what the page shows, and on report
 * pages the date range picker and an Export CSV link for the page's table. Pages with forms pass `editable`,
 * which adds the read-only banner for viewers who cannot save.
 */
export async function PageHeader({
  title,
  description,
  range,
  exportHref,
  actions,
  back,
  editable,
}: {
  title: string;
  description?: ReactNode;
  range?: Range;
  exportHref?: string;
  actions?: ReactNode;
  back?: { href: string; label: string };
  editable?: boolean;
}) {
  const v = editable ? await getViewer() : null;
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
          <div className="flex flex-wrap items-center justify-start gap-2.5 xl:flex-nowrap xl:justify-end">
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
      {v && !v.canEdit ? <ReadOnlyBanner demo={v.kind === "demo"} /> : null}
    </div>
  );
}
