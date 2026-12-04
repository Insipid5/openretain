import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { integer } from "@/lib/format";
import { cn } from "@/lib/utils";

const btn = "inline-flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-border bg-surface px-2.5 text-[13px] font-medium text-fg-2";
const on = "hover:border-border-strong hover:text-fg";
const off = "pointer-events-none opacity-45";

/** "1 to 50 of 7,512" with previous and next. Links (server pages) or buttons (client pages). */
export function Pager({ page, pageSize, total, href, onPage, className }: { page: number; pageSize: number; total: number; href?: (page: number) => string; onPage?: (page: number) => void; className?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const item = (p: number, label: React.ReactNode, rel: "prev" | "next", disabled: boolean) =>
    href ? (
      <Link href={href(p)} rel={rel} aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : undefined} className={cn(btn, disabled ? off : on)} scroll={false}>
        {label}
      </Link>
    ) : (
      <button type="button" onClick={() => onPage?.(p)} disabled={disabled} className={cn(btn, disabled ? off : on)}>
        {label}
      </button>
    );
  return (
    <nav aria-label="Pages" className={cn("flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3", className)} data-testid="pager">
      <p className="text-[12.5px] text-muted num" aria-live="polite">
        {integer(from)} to {integer(to)} of {integer(total)}
      </p>
      <div className="flex items-center gap-1.5">
        {item(page - 1, <><ChevronLeft className="size-3.5" aria-hidden /> Previous</>, "prev", page <= 1)}
        <span className="px-1.5 text-[12.5px] text-muted num">
          {page} / {pages}
        </span>
        {item(page + 1, <>Next <ChevronRight className="size-3.5" aria-hidden /></>, "next", page >= pages)}
      </div>
    </nav>
  );
}
