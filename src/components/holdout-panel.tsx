import Link from "next/link";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import type { HoldoutSide } from "@/lib/retention/service";
import { tooFewText } from "@/lib/retention/power";

const pct1 = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;
const pts = (x: number) => `${x >= 0 ? "+" : "−"}${(Math.round(Math.abs(x) * 1000) / 10).toFixed(1)} pts`;
const n = (x: number) => x.toLocaleString("en-US");

/**
 * What OpenRetain adds over doing nothing: the treated group against a random holdout, with the lift and its 95%
 * interval. `kind` picks the words: cancel flows ("kept") or failed payments ("recovered").
 */
export function HoldoutPanel({ side, kind }: { side: HoldoutSide; kind: "cancel" | "recovery" }) {
  const words =
    kind === "cancel"
      ? { title: "Holdout: what save offers add", good: "kept", groupHint: "cancel attempts shown no offer", treatedName: "Shown the flow's offers", holdoutName: "Holdout (no offer)" }
      : { title: "Holdout: what recovery emails add", good: "recovered", groupHint: "failed payments left to Stripe's retries alone", treatedName: "OpenRetain emails, banner and retry", holdoutName: "Holdout (Stripe's retries only)" };
  const l = side.lift;
  return (
    <Panel className="min-w-0" data-testid={`holdout-${kind}`}>
      <PanelHeader
        title={words.title}
        description={
          side.pct
            ? `${side.pct}% of ${words.groupHint}, picked at random. ${side.since ? `Since ${side.since.toISOString().slice(0, 10)}.` : "Starts with the next one."}`
            : side.since
              ? `The holdout is off now; figures since ${side.since.toISOString().slice(0, 10)}.`
              : "Off. Set a holdout share on the Safety page to measure what OpenRetain adds."
        }
        actions={
          <Link href="/safety" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
            Holdout settings
          </Link>
        }
      />
      {side.since ? (
        <PanelBody className="grid gap-3">
          {l ? (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-[12.5px] text-muted">{words.treatedName}</dt>
                  <dd className="text-[20px] font-semibold tabular-nums text-fg">{pct1(l.treated.rate)}</dd>
                  <dd className="text-[12.5px] text-muted">
                    {n(l.treated.k)} of {n(l.treated.n)} {words.good}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12.5px] text-muted">{words.holdoutName}</dt>
                  <dd className="text-[20px] font-semibold tabular-nums text-fg">{pct1(l.holdout.rate)}</dd>
                  <dd className="text-[12.5px] text-muted">
                    {n(l.holdout.k)} of {n(l.holdout.n)} {words.good}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12.5px] text-muted">Lift</dt>
                  <dd className="text-[20px] font-semibold tabular-nums text-fg" data-testid={`holdout-${kind}-lift`}>
                    {pts(l.lift)}
                  </dd>
                  <dd className="text-[12.5px] text-muted">
                    95% interval {pts(l.low)} to {pts(l.high)}
                  </dd>
                </div>
              </dl>
              <p className="text-[13px] text-fg-2">
                {l.significant
                  ? l.lift > 0
                    ? `OpenRetain's group is ${words.good} more often, and the interval stays above zero.`
                    : `The holdout is ${words.good} more often, and the interval stays below zero.`
                  : "The interval still includes zero: not enough data to tell the groups apart yet."}
                {side.pending ? ` ${n(side.pending)} more ${kind === "cancel" ? "cancel pages are still open" : "failed payments are too recent to count"}.` : ""}
              </p>
              {tooFewText(l.sample, kind === "cancel" ? "cancel attempts" : "failed payments") ? (
                <p className="text-[13px] font-medium text-warn" data-testid={`holdout-${kind}-too-few`}>
                  {tooFewText(l.sample, kind === "cancel" ? "cancel attempts" : "failed payments")}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-[13px] text-fg-2">
              Not enough data yet: both groups need at least one {kind === "cancel" ? "finished cancel attempt" : "failed payment that has settled or is 30 days old"}.
              {side.pending ? ` ${n(side.pending)} waiting.` : ""}
            </p>
          )}
        </PanelBody>
      ) : null}
    </Panel>
  );
}

/**
 * The Overview's first panel: what OpenRetain adds over doing nothing, measured against the random holdout groups
 * (incremental), before the attributed totals below it. Each side shows its lift with the 95% interval, or why there
 * is none yet.
 */
export function IncrementalPanel({ cancel, recovery }: { cancel: HoldoutSide; recovery: HoldoutSide }) {
  const any = cancel.since || recovery.since;
  const cell = (side: HoldoutSide, kind: "cancel" | "recovery") => {
    const label = kind === "cancel" ? "Customers kept by save offers" : "Payments recovered by emails, banner and retry";
    const l = side.lift;
    return (
      <div className="min-w-0" data-testid={`incremental-${kind}`}>
        <dt className="text-[12.5px] text-muted">{label}</dt>
        {l ? (
          <>
            <dd className="text-[22px] font-semibold tabular-nums text-fg">{pts(l.lift)}</dd>
            <dd className="text-[12.5px] text-muted">
              95% interval {pts(l.low)} to {pts(l.high)}
              {l.significant ? "" : ", includes zero: not proven yet"} · {pct1(l.treated.rate)} vs {pct1(l.holdout.rate)} in the holdout ({n(l.treated.n + l.holdout.n)} counted)
            </dd>
            {l.sample.enough ? null : (
              <dd className="text-[12.5px] font-medium text-warn" data-testid={`incremental-${kind}-too-few`}>
                Too few cases to call{l.sample.needed ? `: about ${n(l.sample.needed)} per group needed, the smaller has ${n(l.sample.smallest)}` : ""}.
              </dd>
            )}
          </>
        ) : (
          <dd className="text-[13px] text-fg-2">
            {side.since ? "Not enough data yet: both groups need a finished case." : side.pct ? "Holdout on; the first case starts the comparison." : "Not measured: the holdout is off."}
          </dd>
        )}
      </div>
    );
  };
  return (
    <Panel className="mb-5 min-w-0 xl:mb-6" data-testid="incremental">
      <PanelHeader
        title="Incremental: what OpenRetain adds"
        description={
          any
            ? "Measured against random holdout groups that got no offer or no OpenRetain email, all time. The totals below are attributed: everything that happened after an offer or an email, including customers who would have stayed or paid anyway."
            : "To measure it, set a holdout share on the Safety page: a random few cancel attempts get no offer and a few failed payments get no email, and the difference is OpenRetain's. Until then the totals below are attributed: everything that happened after an offer or an email, including customers who would have stayed or paid anyway."
        }
        actions={
          <Link href="/safety" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
            Holdout settings
          </Link>
        }
      />
      <PanelBody>
        <dl className="grid gap-4 sm:grid-cols-2">
          {cell(cancel, "cancel")}
          {cell(recovery, "recovery")}
        </dl>
      </PanelBody>
    </Panel>
  );
}
