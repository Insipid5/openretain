import {
  ArrowDownRight,
  CalendarClock,
  CircleCheck,
  CircleX,
  CreditCard,
  CreditCard as CardIcon,
  DoorOpen,
  Link2,
  Mail,
  MessageSquareText,
  OctagonX,
  PlugZap,
  RefreshCcw,
  ShieldHalf,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { notFound } from "next/navigation";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { RiskCard } from "@/components/risk";
import { customerRisk, getCustomer } from "@/lib/data";
import { fmtDate, fmtDateTime, money, kpiMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customer" };

const EVENT: Record<string, { label: string; icon: LucideIcon; tone: "good" | "bad" | "warn" | "neutral" }> = {
  flow_opened: { label: "Opened the cancel flow", icon: ShieldHalf, tone: "neutral" },
  survey_answered: { label: "Answered the survey", icon: MessageSquareText, tone: "neutral" },
  saved: { label: "Saved", icon: CircleCheck, tone: "good" },
  canceled: { label: "Cancelled", icon: CircleX, tone: "bad" },
  payment_failed: { label: "Payment failed", icon: CreditCard, tone: "warn" },
  dunning_email: { label: "Recovery email sent", icon: Mail, tone: "neutral" },
  update_card_opened: { label: "Opened the update-card link", icon: Link2, tone: "neutral" },
  card_updated: { label: "Updated the card", icon: PlugZap, tone: "good" },
  payment_recovered: { label: "Payment recovered", icon: RefreshCcw, tone: "good" },
  payment_lost: { label: "Payment written off", icon: OctagonX, tone: "bad" },
  subscription_ended: { label: "Subscription ended", icon: DoorOpen, tone: "bad" },
  downgraded: { label: "Moved to a cheaper plan", icon: ArrowDownRight, tone: "warn" },
  card_expiry_email: { label: "Card-expiry email sent", icon: CardIcon, tone: "neutral" },
  pause_reminder_email: { label: "Pause-ending reminder sent", icon: CalendarClock, tone: "neutral" },
  winback_email: { label: "Win-back email sent", icon: Undo2, tone: "neutral" },
  winback_opened: { label: "Opened the comeback link", icon: Link2, tone: "good" },
  unsubscribed: { label: "Unsubscribed from marketing emails", icon: Mail, tone: "neutral" },
  subscription_started: { label: "Subscription started", icon: CircleCheck, tone: "good" },
  resubscribed: { label: "Came back", icon: Undo2, tone: "good" },
  schedule_released: { label: "Subscription schedule released (later phases on record)", icon: CalendarClock, tone: "neutral" },
};

const monthYear = (m: number | null, y: number | null) => (m && y ? `${String(m).padStart(2, "0")}/${y}` : "–");

const TONE = {
  good: "bg-good-soft text-good",
  bad: "bg-bad-soft text-bad",
  warn: "bg-warn-soft text-warn",
  neutral: "bg-surface-2 text-fg-2 ring-1 ring-border",
} as const;

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  await requireViewer();
  const id = Number((await params).id);
  const [data, risk] = Number.isInteger(id) ? await Promise.all([getCustomer(id), customerRisk(id)]) : [null, null];
  if (!data) notFound();
  const { customer: c, timeline, sessions, payments } = data;
  const saved = sessions.filter((s) => s.outcome === "saved").length;
  // Every email the customer got: the failed-payment emails and the lifecycle ones on the timeline.
  const recoveryEmails = payments.reduce((n, p) => n + p.emailsSent, 0);
  const lifecycleEmails = timeline.filter((e) => ["card_expiry_email", "pause_reminder_email", "winback_email"].includes(e.type)).length;
  const name = c.name || c.email || c.stripeId;
  return (
    <>
      <PageHeader back={{ href: "/customers", label: "Customers" }} title={name} />
      <Panel className="mb-5 overflow-hidden">
        <div className="flex flex-wrap items-center gap-4 px-5 py-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-[18px] font-semibold text-on-primary display" aria-hidden>
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-fg">{c.email ?? name}</p>
            <p className="truncate text-[12.5px] text-muted num">{c.stripeId}</p>
          </div>
          <StatusBadge status={c.status} />
        </div>
        {risk ? (
          <div className="border-t border-border">
            <RiskCard risk={risk} />
          </div>
        ) : null}
        <dl className="grid grid-cols-2 gap-px border-t border-border bg-border sm:grid-cols-3">
          {[
            ["Plan", `${c.plan ?? "–"} · ${c.interval === "year" ? "annual" : "monthly"}`],
            ["Customer since", fmtDate(c.customerSince)],
            ["Card expires", monthYear(c.cardExpMonth, c.cardExpYear)],
            ...(c.status === "canceled"
              ? [
                  ["Ended", fmtDate(c.canceledAt)],
                  ["Currency", c.currency],
                ]
              : [
                  ["Pause ends", c.pauseResumesAt ? fmtDate(c.pauseResumesAt) : "Not paused"],
                  ["Discount ends", c.discountEndsAt ? fmtDate(c.discountEndsAt) : "No discount"],
                ]),
            ["Last change", fmtDate(c.updatedAt)],
          ].map(([k, val]) => (
            <div key={k} className="bg-surface px-5 py-3">
              <dt className="text-muted label">{k}</dt>
              <dd className="mt-0.5 truncate text-[13.5px] text-fg">{val}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <KpiGrid
        className="mb-5"
        items={[
          c.status === "canceled"
            ? { label: "Last MRR", ...kpiMoney(c.mrrCents, c.currency), sub: `ended ${fmtDate(c.canceledAt)}` }
            : { label: "MRR", ...kpiMoney(c.mrrCents, c.currency), sub: c.plan ?? undefined },
          { label: "Cancel flows", value: String(sessions.length), sub: `${saved} saved` },
          { label: "Failed payments", value: String(payments.length), sub: `${payments.filter((p) => p.status === "recovered").length} recovered` },
          { label: "Emails sent", value: String(recoveryEmails + lifecycleEmails), sub: `${lifecycleEmails} lifecycle · ${recoveryEmails} recovery` },
        ]}
      />
      <Panel>
        <PanelHeader title="Timeline" description="Every cancel flow, payment and email, newest first." />
        {timeline.length ? (
          <ol className="relative px-5 pb-5">
            {timeline.map((e, i) => {
              const ev = EVENT[e.type] ?? { label: e.type, icon: ShieldHalf, tone: "neutral" as const };
              const Icon = ev.icon;
              return (
                <li key={e.id} className="relative grid grid-cols-[36px_minmax(0,1fr)] gap-3 pb-4 last:pb-0">
                  {i < timeline.length - 1 ? <span aria-hidden className="absolute top-9 bottom-0 left-[17.5px] border-l border-dashed border-border-strong" /> : null}
                  <span className={cn("relative grid size-9 place-items-center rounded-full", TONE[ev.tone])}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 pt-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <p className="font-medium text-fg">{ev.label}</p>
                      <p className="flex items-baseline gap-3 text-[12.5px] text-muted">
                        {e.amountCents != null && e.currency ? <span className="font-medium text-fg num">{money(e.amountCents, e.currency)}</span> : null}
                        <time dateTime={e.at.toISOString()} className="num">
                          {fmtDateTime(e.at)}
                        </time>
                      </p>
                    </div>
                    {e.detail ? <p className="mt-0.5 text-[13px] break-words text-fg-2">{e.detail}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="px-5 pb-6 text-[13px] text-muted">Nothing recorded yet.</p>
        )}
      </Panel>
    </>
  );
}
