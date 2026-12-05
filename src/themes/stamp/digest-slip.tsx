import { slipDay } from "@/lib/format";
import { DigestRows } from "@/themes/digest-rows";
import type { DigestSlipProps } from "@/themes/slot-types";
import { Barcode, Rule, Slip } from "./paper";

/** The weekly digest as a typed slip, like the receipt on /why: what lands in the inbox every Monday. */
export function StampDigestSlip(p: DigestSlipProps) {
  return (
    <section aria-label="Digest preview" data-testid="digest-preview">
      <Slip className="px-5 pt-7 pb-6 text-[12.5px] uppercase sm:px-6">
        <div className="text-center">
          <p className="text-[14px] font-bold tracking-[0.04em]">Weekly digest</p>
          <p className="sl-muted [overflow-wrap:anywhere]">{p.workspace}</p>
          <p className="sl-muted">
            {slipDay(p.from, false)} – {slipDay(p.to)}
          </p>
        </div>
        <Rule />
        <DigestRows p={p} muted="sl-muted" good="sl-good" bad="sl-bad" rule="border-dashed border-[var(--paper-rule)]" head="text-[11px]" />
        <Rule />
        <p className="text-[11px] leading-snug normal-case sl-muted">Subject: {p.subject}</p>
        <Barcode seed={`${p.from}${p.subject}`} bars={40} />
        <p className="mt-1.5 text-center text-[10.5px] tracking-[0.08em] sl-muted">{p.appName} · every Monday</p>
      </Slip>
    </section>
  );
}
