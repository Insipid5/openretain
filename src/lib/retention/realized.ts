/*
 * Realized revenue from saves: what Stripe actually collected from saved customers after the save, less what was
 * refunded, until they cancelled. "MRR saved" is a promise (what stays billed); this is what came in. The discount's
 * cost is already in it (the invoices were paid at the discounted price), and so is later churn (nothing is collected
 * after the cancellation). Pure: the caller loads the rows (src/lib/retention/service.ts, realizedReport).
 */

export interface RealizedSave {
  customerId: number;
  at: Date;
  currency: string;
}

export interface MoneyRow {
  customerId: number;
  kind: "paid" | "refund";
  amountCents: number;
  currency: string;
  at: Date;
}

export interface Realized {
  /** Saves counted: made since money tracking began. */
  saves: number;
  /** Of those, customers who cancelled later. */
  churned: number;
  collectedCents: number;
  refundedCents: number;
  netCents: number;
  /** netCents ÷ saves (null without saves). */
  perSaveCents: number | null;
  /** Average months from the save to the cancellation or today. */
  avgMonths: number | null;
  /** Amounts in currencies the reporting currency has no rate for, left out. */
  skipped: number;
}

const MONTH = 30.44 * 86_400_000;

/**
 * Each save owns the payments and refunds of its customer from the save until the next save of that customer, their
 * cancellation, or `now`, whichever comes first. `convert` turns cents of a currency into reporting cents (null: no rate).
 */
export function realized(
  saves: RealizedSave[],
  money: MoneyRow[],
  canceledAt: Map<number, Date | null>,
  now: Date,
  convert: (cents: number, currency: string) => number | null,
): Realized {
  const out: Realized = { saves: 0, churned: 0, collectedCents: 0, refundedCents: 0, netCents: 0, perSaveCents: null, avgMonths: null, skipped: 0 };
  const byCustomer = new Map<number, RealizedSave[]>();
  for (const s of saves) byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s]);
  const moneyBy = new Map<number, MoneyRow[]>();
  for (const m of money) moneyBy.set(m.customerId, [...(moneyBy.get(m.customerId) ?? []), m]);
  let months = 0;
  for (const [customerId, list] of byCustomer) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime());
    const gone = canceledAt.get(customerId) ?? null;
    list.forEach((s, i) => {
      const next = list[i + 1]?.at ?? null;
      const churnedHere = Boolean(gone && gone > s.at && (!next || gone <= next));
      const end = Math.min(next?.getTime() ?? Infinity, churnedHere ? gone!.getTime() : Infinity, now.getTime());
      out.saves++;
      if (churnedHere) out.churned++;
      months += Math.max(0, end - s.at.getTime()) / MONTH;
      for (const m of moneyBy.get(customerId) ?? []) {
        const t = m.at.getTime();
        // A payment at the moment of the cancellation still counts (the last invoice); nothing after it.
        if (t < s.at.getTime() || t > end) continue;
        const v = convert(m.amountCents, m.currency);
        if (v === null) {
          out.skipped++;
          continue;
        }
        if (m.kind === "paid") out.collectedCents += v;
        else out.refundedCents += v;
      }
    });
  }
  out.netCents = out.collectedCents - out.refundedCents;
  out.perSaveCents = out.saves ? Math.round(out.netCents / out.saves) : null;
  out.avgMonths = out.saves ? months / out.saves : null;
  return out;
}
