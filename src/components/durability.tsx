import { Panel, PanelHeader } from "@/components/ui/panel";
import { integer } from "@/lib/format";
import { HORIZONS, MIN_DURABLE_SAVES, type Durability } from "@/lib/retention/durability";
import type { DurabilityView } from "@/lib/data";
import { cn } from "@/lib/utils";

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);

/** "Still active after 90 days": 41 of 52 saves. */
export function stillActive(d: Durability, h: 30 | 90 | 180 = 90) {
  const s = d[h];
  return { value: pct(s.rate), sub: s.eligible ? `${integer(s.active)} of ${integer(s.eligible)} saves` : `no save is ${h} days old yet` };
}

/** Save durability for a flow (or the workspace): survival at 30/90/180 days, why the others left, and per offer. */
export function DurabilityPanel({ view, scope }: { view: DurabilityView; scope: string }) {
  const { overall, stay, byOffer } = view;
  const any = overall[30].eligible > 0;
  return (
    <Panel className="mb-6" data-testid="save-durability">
      <PanelHeader
        title="Save durability"
        description={
          <>
            Of the customers {scope} who took an offer, how many still had a live subscription 30, 90 and 180 days later, and when the others cancelled: while the offer ran, or after it
            ended.{" "}
            {stay.observed === null
              ? `Assumed, not yet observed: adaptive offers count a save as keeping its MRR for the whole ${stay.horizon}-month horizon until ${MIN_DURABLE_SAVES} saves are 90 days old (${integer(stay.saves)} so far).`
              : `Observed: adaptive offers now weigh each save by the stay seen here, ${pct(stay.observed)} of the next ${stay.horizon} months, blended with the full-horizon assumption to ${pct(stay.factor)} (${integer(stay.saves)} saves).`}{" "}
            The horizon is set on the Safety page.
          </>
        }
      />
      <div className="grid gap-px border-t border-border bg-border sm:grid-cols-3">
        {HORIZONS.map((h) => {
          const s = overall[h];
          return (
            <div key={h} className="bg-surface px-5 py-4" data-testid={`durability-${h}`}>
              <p className="text-[12.5px] text-muted">Still active after {h} days</p>
              <p className="mt-1 text-[24px] leading-none font-semibold text-fg num">{pct(s.rate)}</p>
              <p className="mt-1.5 text-[12.5px] text-muted">
                {s.eligible
                  ? `${integer(s.active)} of ${integer(s.eligible)} saves · ${integer(s.canceledDuringOffer)} cancelled during the offer · ${integer(s.canceledAfterOffer)} after it ended`
                  : `No save is ${h} days old yet.`}
              </p>
            </div>
          );
        })}
      </div>
      {any && byOffer.length ? (
        <div className="overflow-x-auto border-t border-border px-5 py-3">
          <table className="w-full text-[13px]">
            <caption className="sr-only">Save durability per offer</caption>
            <thead>
              <tr className="text-left text-muted label">
                <th scope="col" className="py-1.5 pr-4 font-normal">
                  Offer
                </th>
                {HORIZONS.map((h) => (
                  <th key={h} scope="col" className="py-1.5 pr-2 text-right font-normal">
                    {h} days
                  </th>
                ))}
                <th scope="col" className="hidden py-1.5 text-right font-normal sm:table-cell">
                  Left after the offer ended
                </th>
              </tr>
            </thead>
            <tbody>
              {byOffer.map((o) => (
                <tr key={`${o.offerId}-${o.label}`} className="border-t border-border">
                  <td className="py-2 pr-4 font-medium text-fg">{o.label}</td>
                  {HORIZONS.map((h) => (
                    <td key={h} className={cn("py-2 pr-2 text-right num", !o.d[h].eligible && "text-muted")} title={`${o.d[h].active} of ${o.d[h].eligible} saves still active`}>
                      {pct(o.d[h].rate)}
                    </td>
                  ))}
                  <td className="hidden py-2 text-right num sm:table-cell">{integer(o.d[180].eligible ? o.d[180].canceledAfterOffer : o.d[90].canceledAfterOffer)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Panel>
  );
}
