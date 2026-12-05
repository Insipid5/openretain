"use client";

import { CalendarDays } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { shortDay } from "@/lib/format";
import { cn } from "@/lib/utils";

const PRESETS = [
  { days: 7, label: "7d" },
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 365, label: "12m" },
] as const;

/** 7d / 30d / 90d / 12m and a custom from–to range, kept in the URL (?range= or ?from=&to=). */
export function DateRangePicker({ from, to, preset, today }: { from: string; to: string; preset: number | null; today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from, to });
  const ref = useRef<HTMLDivElement>(null);

  // A new range from the URL resets the draft (during render, not in an effect).
  const [shown, setShown] = useState({ from, to });
  if (shown.from !== from || shown.to !== to) {
    setShown({ from, to });
    setDraft({ from, to });
  }
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  function go(next: Record<string, string | null>) {
    const q = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    router.push(`${pathname}?${q}`, { scroll: false });
  }

  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const seg = "h-8 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-[13px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg sm:px-3";
  const on = "bg-primary text-on-primary hover:bg-primary hover:text-on-primary";
  return (
    <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 xl:flex-nowrap" ref={ref}>
      <span className="hidden text-[13px] whitespace-nowrap text-muted num min-[1400px]:inline">
        {shortDay(from, !sameYear)} – {shortDay(to, true)}
      </span>
      <div role="group" aria-label="Date range" className="flex gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-0.5">
        {PRESETS.map((p) => (
          <button key={p.days} type="button" aria-pressed={preset === p.days} onClick={() => go({ range: String(p.days), from: null, to: null })} className={cn(seg, preset === p.days && on)}>
            {p.label}
          </button>
        ))}
        <button type="button" aria-expanded={open} aria-pressed={preset === null} onClick={() => setOpen((o) => !o)} className={cn(seg, "inline-flex items-center gap-1.5", preset === null && on)}>
          <CalendarDays className="size-3.5" aria-hidden />
          Custom
        </button>
      </div>
      {open ? (
        <form
          aria-label="Custom date range"
          className="absolute top-full right-0 z-40 mt-2 grid w-64 gap-3 rounded-[var(--radius-panel)] bg-surface p-4 shadow-[var(--shadow-pop)]"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.from && draft.to && draft.from <= draft.to) {
              go({ from: draft.from, to: draft.to, range: null });
              setOpen(false);
            }
          }}
        >
          <label className="field">
            From
            <input type="date" max={today} value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
          </label>
          <label className="field">
            To
            <input type="date" max={today} value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
          </label>
          <Button type="submit" disabled={!draft.from || !draft.to || draft.from > draft.to}>
            Apply range
          </Button>
        </form>
      ) : null}
    </div>
  );
}
