import { Search, SearchX, ShieldCheck, Siren } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { MoneyCell } from "@/components/ui/money";
import { Pager } from "@/components/ui/pager";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { KpiGrid } from "@/components/kpi";
import { RiskMeter } from "@/components/risk";
import { requireViewer } from "@/lib/auth";
import { atRiskCustomers, currencyStatus, listCustomers, type RiskView } from "@/lib/data";
import { AT_RISK, HIGH_RISK } from "@/lib/retention/risk";
import { fmtDate, integer, money, relativeTime, kpiMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customers" };

const STATUSES = [
  { id: "", label: "All" },
  { id: "active", label: "Active" },
  { id: "past_due", label: "Payment failing" },
  { id: "canceled", label: "Cancelled" },
];

const chip = (on: boolean) =>
  cn(
    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors",
    on ? "border-primary bg-primary text-on-primary" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:text-fg",
  );

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const sp = await searchParams;
  const pageArg = Number(sp.page ?? 1);
  if (sp.view === "at-risk") return <AtRisk page={pageArg} level={String(sp.level ?? "risk")} />;
  const q = String(sp.q ?? "").slice(0, 80);
  const status = String(sp.status ?? "");
  const [{ rows, total, page, pageSize }, { reporting }] = await Promise.all([listCustomers(q, status, pageArg), currencyStatus()]);
  const qs = (s: string, p?: number) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (s) u.set("status", s);
    if (p && p > 1) u.set("page", String(p));
    const str = u.toString();
    return str ? `?${str}` : "";
  };
  return (
    <>
      <PageHeader
        title="Customers"
        description="Every subscriber from Stripe, most recently changed first. Open one for the full timeline."
        exportHref={`/api/export?kind=customers${q ? `&q=${encodeURIComponent(q)}` : ""}${status ? `&status=${status}` : ""}`}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Status" className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <Link
              key={s.id}
              href={`/customers${qs(s.id)}`}
              aria-current={status === s.id ? "true" : undefined}
              className={chip(status === s.id)}
            >
              {s.label}
            </Link>
          ))}
          <Link href="/customers?view=at-risk" className={chip(false)}>
            <Siren className="size-3.5" aria-hidden />
            At risk
          </Link>
        </nav>
        <form role="search" className="flex w-full gap-2 sm:w-auto">
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <div className="relative min-w-0 flex-1 sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input name="q" defaultValue={q} placeholder="Name, email or cus_..." aria-label="Search customers" className="pl-9" />
          </div>
          <Button type="submit" variant="quiet">
            Search
          </Button>
        </form>
      </div>
      <Panel className="pt-3">
        <DataTable
          caption="Customers"
          testId="customers"
          initialSort={null}
          empty={
            q || status
              ? { title: "No customers match", children: q ? `Nobody's name, email or Stripe id contains “${q}”${status ? " with this status" : ""}.` : "No customer has this status right now.", icon: <SearchX />, action: <Link href="/customers" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px]">Show everyone</Link> }
              : { title: "No customers yet", children: "Customers appear when they open a cancel flow or Stripe reports a failed payment.", action: <Link href="/install" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px]">Open Install</Link> }
          }
          columns={[
            { key: "customer", label: "Customer", width: "30%", wrap: true },
            { key: "plan", label: "Plan", hideBelow: "3xl", width: "16%" },
            { key: "status", label: "Status", hideBelow: "md", width: "16%" },
            { key: "mrr", label: "MRR", numeric: true, width: "13%", wrap: true, className: "@xl:whitespace-nowrap" },
            { key: "flows", label: "Cancel flows", numeric: true, hideBelow: "3xl", width: "10%" },
            { key: "last", label: "Last activity", hideBelow: "lg", align: "right", width: "15%" },
          ]}
          rows={rows.map(({ c, lastAt, flows }) => ({
            id: c.id,
            cells: {
              customer: {
                node: (
                  <span className="block min-w-0">
                    <Link href={`/customers/${c.id}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                      {c.name || c.email || c.stripeId}
                    </Link>
                    <span className="block max-w-[260px] truncate text-[12px] text-muted max-sm:max-w-[48vw]">{c.email}</span>
                    <StatusBadge status={c.status} className="mt-1 @md:hidden" />
                  </span>
                ),
                sort: (c.name || c.email || c.stripeId).toLowerCase(),
              },
              plan: {
                node: (
                  <span className="inline-flex items-center gap-1.5 text-fg-2">
                    {c.plan ?? "–"}
                    {c.interval === "year" ? <Badge tone="neutral">annual</Badge> : null}
                  </span>
                ),
                sort: c.plan ?? "",
              },
              status: { node: <StatusBadge status={c.status} />, sort: c.status },
              mrr: { node: <MoneyCell cents={c.mrrCents} currency={c.currency} reporting={reporting} was={c.status === "canceled"} />, sort: c.mrrCents },
              flows: { node: flows, sort: flows },
              last: { node: <span className="text-muted" title={fmtDate(lastAt)}>{lastAt ? relativeTime(lastAt) : "–"}</span>, sort: lastAt ? lastAt.getTime() : null },
            },
          }))}
        />
        <Pager page={page} pageSize={pageSize} total={total} href={(p) => `/customers${qs(status, p)}`} />
      </Panel>
    </>
  );
}

const LEVEL_TONE = { high: "bad", medium: "warn", low: "neutral", none: "neutral" } as const;
const VIEWS: { id: RiskView; label: string }[] = [
  { id: "risk", label: "At risk" },
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "watch", label: "Watch" },
];

async function AtRisk({ page: pageArg, level }: { page: number; level: string }) {
  const view: RiskView = VIEWS.some((v) => v.id === level) ? (level as RiskView) : "risk";
  const { top, total, page, pageSize, high, medium, low, active, highMrrCents, mediumMrrCents, currency } = await atRiskCustomers(pageArg, view);
  const count: Record<RiskView, number> = { risk: high + medium, high, medium, watch: low };
  const href = (v: RiskView, p = 1) => `/customers?view=at-risk${v !== "risk" ? `&level=${v}` : ""}${p > 1 ? `&page=${p}` : ""}`;
  const share = active ? (high + medium) / active : 0;
  return (
    <>
      <PageHeader
        title="Customers"
        description="The customers most likely to churn next, scored 0–100 from failed payments, expired cards, discounts and pauses that end soon, recent cancel attempts, downgrades and tenure. One weak signal only puts a customer on the watch list."
      />
      <nav aria-label="Status" className="mb-4 flex flex-wrap gap-1.5">
        {STATUSES.map((s) => (
          <Link key={s.id} href={`/customers${s.id ? `?status=${s.id}` : ""}`} className={chip(false)}>
            {s.label}
          </Link>
        ))}
        <Link href="/customers?view=at-risk" aria-current="true" className={chip(true)}>
          <Siren className="size-3.5" aria-hidden />
          At risk
        </Link>
      </nav>
      <KpiGrid
        className="mb-5"
        items={[
          {
            label: "At risk",
            value: integer(high + medium),
            sub: `${(share * 100).toFixed(1)}% of ${integer(active)} active customers`,
            hint: `A score of ${AT_RISK} or more: a failing payment or an expired card on its own, otherwise two signals at once.`,
          },
          { label: "MRR at risk", short: "MRR at risk", ...kpiMoney(highMrrCents + mediumMrrCents, currency), sub: `${money(highMrrCents, currency)} of it at high risk` },
          { label: "High risk", value: integer(high), sub: `score ${HIGH_RISK} or more`, hint: "Several signals at once, usually a failing payment on a card that has expired." },
          { label: "Watch", value: integer(low), sub: "one weak signal, not at risk yet", hint: "A new sign-up, a discount or pause that ends soon, a card that expires this month, one cancel click: worth a look, not an alarm." },
        ]}
      />
      <Panel className="pt-1">
        <PanelHeader
          title={view === "watch" ? "Watch list" : view === "high" ? "High risk" : view === "medium" ? "Medium risk" : "Customers at risk"}
          description={`Highest score first. Points: payment failing 40 · card expired 30 or expiring 15 · kept by a discount that ends soon 20 · pause ending 15 · cancel attempt in 60 days 15 · downgrade 15 · new customer 10 · usage signals from your product (inactive, usage falling, low health score) up to 30. At risk from ${AT_RISK}, high from ${HIGH_RISK}.`}
        />
        <nav aria-label="Risk level" className="flex flex-wrap gap-1.5 px-5 pb-3">
          {VIEWS.map((v) => (
            <Link key={v.id} href={href(v.id)} aria-current={view === v.id ? "true" : undefined} className={cn(chip(view === v.id), "h-7 px-2.5 text-[12.5px]")} data-testid={`risk-view-${v.id}`}>
              {v.label}
              <span className={cn("num", view === v.id ? "opacity-80" : "text-muted")}>{integer(count[v.id])}</span>
            </Link>
          ))}
        </nav>
        <DataTable
          caption="Customers at risk"
          testId="at-risk"
          initialSort={{ key: "score", dir: "desc" }}
          empty={{ title: view === "watch" ? "Nobody on the watch list" : "Nobody is at risk right now", children: "No failing payments, expired cards, ending discounts or recent cancel attempts among active customers.", icon: <ShieldCheck /> }}
          columns={[
            { key: "customer", label: "Customer", wrap: true },
            { key: "score", label: "Risk", numeric: true },
            { key: "why", label: "Why", hideBelow: "xl", sortable: false, wrap: true },
            { key: "plan", label: "Plan", hideBelow: "3xl" },
            { key: "mrr", label: "MRR", numeric: true, wrap: true, className: "@xl:whitespace-nowrap" },
          ]}
          rows={top.map(({ customer: c, risk }) => ({
            id: c.id,
            cells: {
              customer: {
                node: (
                  <span className="block min-w-0">
                    <Link href={`/customers/${c.id}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                      {c.name || c.email || c.stripeId}
                    </Link>
                    {risk.reasons[0] ? (
                      <span className="block text-[12px] leading-snug text-muted @xl:hidden" title={risk.reasons.map((r) => r.label).join(" · ")}>
                        {risk.reasons[0].label}
                        {risk.reasons.length > 1 ? <span className="ml-1 whitespace-nowrap text-fg-2 num">+{risk.reasons.length - 1}</span> : null}
                      </span>
                    ) : null}
                  </span>
                ),
                sort: (c.name || c.email || c.stripeId).toLowerCase(),
              },
              score: { node: <RiskMeter score={risk.score} level={risk.level} />, sort: risk.score },
              why: (
                <span className="flex max-w-[460px] flex-wrap gap-1">
                  {risk.reasons.map((r) => (
                    <Badge key={r.label} tone={LEVEL_TONE[risk.level]}>
                      {r.label}
                    </Badge>
                  ))}
                </span>
              ),
              plan: { node: <span className="text-fg-2">{c.plan ?? "–"}</span>, sort: c.plan ?? "" },
              mrr: { node: <MoneyCell cents={c.mrrCents} currency={c.currency} reporting={currency} />, sort: c.mrrCents },
            },
          }))}
        />
        <Pager page={page} pageSize={pageSize} total={total} href={(p) => href(view, p)} />
      </Panel>
    </>
  );
}
