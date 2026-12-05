import type { ReactNode } from "react";
import { brand } from "@/config/brand";
import { cn } from "@/lib/utils";
import type { LoginFormKind } from "@/themes/slot-types";
import { Barcode, Rubber, Slip } from "./paper";

/** Stamp's mark: a round rubber stamp with a check. */
export function StampMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-6 shrink-0", className)}>
      <circle cx="12" cy="12" r="10.5" fill="none" stroke="var(--mark-fg)" strokeWidth="2" />
      <circle cx="12" cy="12" r="7.2" fill="none" stroke="var(--mark-fg)" strokeWidth="1" strokeDasharray="1.6 1.6" />
      <path d="M8.2 12.3l2.6 2.6 5-5.4" fill="none" stroke="var(--mark-fg)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Sign-in as a form slip on the red desk. */
const FORM_NO: Record<LoginFormKind, string> = { "sign-in": "Form OR-1 · Sign in", join: "Form OR-2 · Join", verify: "Form OR-3 · Verify" };

export function StampLoginFrame({ title, children, form = "sign-in" }: { title: string; children: ReactNode; form?: LoginFormKind }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--nav-bg)] px-5 py-10">
      <div className="mb-6 flex items-center gap-2.5 text-[var(--nav-fg)]">
        <StampMark />
        <span className="text-[20px] font-semibold tracking-[-0.01em] display">{brand.name}</span>
      </div>
      <div className="w-full max-w-[400px]">
        <Slip className="px-7 pt-8 pb-6">
          <p className="text-center text-[11px] tracking-[0.12em] uppercase sl-muted">{FORM_NO[form]}</p>
          <h1 className="sl-big mt-2 text-[34px]">{title}</h1>
          <hr className="sl-rule" />
          <div className="font-[family-name:var(--font-ui)] text-[13.5px]">{children}</div>
          <Barcode seed="login" bars={34} className="h-8" />
        </Slip>
      </div>
    </div>
  );
}

/** Inside the customer's cancel card: a perforated tear line along the top edge. */
export function StampFlowAccent() {
  return <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[4px] h-[6px] bg-[radial-gradient(circle_2.5px_at_6px_50%,var(--bg)_96%,transparent)] bg-[length:12px_100%] bg-repeat-x opacity-70" />;
}

/** After a save: the KEPT stamp, in the workspace's accent colour. */
export function StampKeptMark() {
  return (
    <Rubber rotate={-7} className="text-[22px] [color:var(--accent)]">
      Kept
    </Rubber>
  );
}
