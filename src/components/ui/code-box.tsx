"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Code to paste somewhere else, with a copy button. */
/** `wrap={false}` keeps lines whole and scrolls sideways (JSON, where a break inside a string misleads). */
export function CodeBox({ code, label, testId, className, lang, wrap = true }: { code: string; label: string; testId?: string; className?: string; lang?: string; wrap?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={cn("min-w-0 overflow-hidden rounded-[var(--radius-control)] border border-border bg-surface-2", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-1.5">
        <span className="truncate text-muted label">{lang ?? label}</span>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            await navigator.clipboard?.writeText(code).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-[12px] font-medium text-fg-2 hover:bg-surface hover:text-fg [&_svg]:size-3.5"
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre
        className={cn("max-h-[360px] min-w-0 overflow-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-fg", wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre")} data-testid={testId} tabIndex={0} aria-label={label}>
        {code}
      </pre>
    </div>
  );
}
