/*
 * Why a failed payment came back. Stripe's own retries (Smart Retries) recover a large share of failed invoices with no
 * help, so OpenRetain counts as its own only the recoveries where the customer acted on something OpenRetain did before
 * the invoice was paid: opened the update-card link from a recovery email, or added a new card (OpenRetain retries the
 * open invoice the moment a card is added). Everything else is Stripe's retry alone, or "other" (paid outside Stripe,
 * or an invoice the customer pays by hand). Pure, so every bucket is unit-tested.
 */

export const RECOVERY_CAUSES = ["openretain", "stripe_retry", "other"] as const;
export type RecoveryCause = (typeof RECOVERY_CAUSES)[number];

export const RECOVERY_CAUSE_LABELS: Record<RecoveryCause, string> = {
  openretain: "After an OpenRetain email or card update",
  stripe_retry: "By Stripe's retry alone",
  other: "Other or manual",
};

export interface RecoveryEvidence {
  /** Recovery emails sent for this invoice before it was paid. */
  emailsSent: number;
  /** First time the customer opened the update-card link (from a recovery, card-expiry or pause email). */
  linkOpenedAt?: Date | null;
  /** When a new card was added while the invoice was open (OpenRetain retried the invoice then). */
  cardUpdatedAt?: Date | null;
  /** When the invoice was paid. */
  paidAt: Date;
  /** Stripe's invoice.paid_out_of_band: marked paid outside Stripe (cash, bank transfer, a manual note). */
  paidOutOfBand?: boolean;
  /** The invoice's collection method: a send_invoice invoice is paid by the customer by hand, Stripe does not retry it. */
  collectionMethod?: string | null;
}

export interface Attribution {
  cause: RecoveryCause;
  /** One line for the table and the timeline: what happened before the payment. */
  evidence: string;
}

const before = (d: Date | null | undefined, paidAt: Date) => Boolean(d && d.getTime() <= paidAt.getTime());

export function attributeRecovery(e: RecoveryEvidence): Attribution {
  const emails = e.emailsSent > 0 ? `${e.emailsSent} email${e.emailsSent === 1 ? "" : "s"} sent` : "no email sent";
  if (e.paidOutOfBand) return { cause: "other", evidence: "Marked paid outside Stripe" };
  const opened = before(e.linkOpenedAt, e.paidAt);
  const card = before(e.cardUpdatedAt, e.paidAt);
  if (opened || card) {
    const steps = [emails, opened && "update-card link opened", card && "new card added and retried"].filter(Boolean);
    return { cause: "openretain", evidence: `${steps.join(", ")}, then paid` };
  }
  if (e.collectionMethod === "send_invoice") return { cause: "other", evidence: `Invoice paid by the customer (${emails})` };
  return { cause: "stripe_retry", evidence: `Paid on a Stripe retry (${emails}, link not opened)` };
}

/** A stored cause, with rows from before it was recorded counted as "other" (never as OpenRetain's). */
export function causeOf(v: string | null | undefined): RecoveryCause {
  return (RECOVERY_CAUSES as readonly string[]).includes(v ?? "") ? (v as RecoveryCause) : "other";
}
