import { Search, Siren } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { KpiGrid } from "@/components/kpi";
import { RiskMeter } from "@/components/risk";
import { requireViewer } from "@/lib/auth";
import { atRiskCustomers, listCustomers } from "@/lib/data";
import { fmtDate, money, relativeTime } from "@/lib/format";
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
  if (sp.view === "at-risk") return <AtRisk />;
  const q = String(sp.q ?? "").slice(0, 80);
  const status = String(sp.status ?? "");
  const rows = await listCustomers(q, status);
  const qs = (s: string) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (s) p.set("status", s);
    const str = p.toString();
    return str ? `?${str}` : "";
  };
  return (
    <>
      <PageHeader
        title="Customers"
        description="Everyone who opened a cancel flow or had a failed payment. Open one for the full timeline."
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
          initialSort={null}
          empty="No customers match."
          columns={[
            { key: "customer", label: "Customer" },
            { key: "plan", label: "Plan", hideOnMobile: true },
            { key: "status", label: "Status" },
            { key: "mrr", label: "MRR", numeric: true },
            { key: "flows", label: "Cancel flows", numeric: true, hideOnMobile: true },
            { key: "last", label: "Last activity", hideOnMobile: true },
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
                    <span className="block max-w-[260px] truncate text-[12px] text-muted">{c.email}</span>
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
              mrr: { node: money(c.mrrCents, c.currency), sort: c.mrrCents },
              flows: { node: flows, sort: flows },
              last: { node: <span className="text-muted" title={fmtDate(lastAt)}>{lastAt ? relativeTime(lastAt) : "–"}</span>, sort: lastAt ? lastAt.getTime() : null },
            },
          }))}
        />
        {rows.length === 200 ? <p className="border-t border-border px-5 py-3 text-[12.5px] text-muted">Showing the 200 most recent. Search to narrow down.</p> : null}
      </Panel>
    </>
  );
}

async function AtRisk() {
  const { top, high, medium, low, highMrrCents, mediumMrrCents, currency } = await atRiskCustomers();
  return (
    <>
      <PageHeader
        title="Customers"
        description="The customers most likely to churn next, scored 0–100 from failed payments, expiring cards, discounts and pauses that end soon, recent cancel attempts, downgrades and tenure."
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
          { label: "High risk", value: String(high), sub: "score 50 or more", hint: "Several signals at once, usually a failing payment plus an expiring card or a recent cancel attempt." },
          { label: "MRR at high risk", short: "High-risk MRR", value: money(highMrrCents, currency), sub: `${currency} per month` },
          { label: "Medium risk", value: String(medium), sub: "score 25 to 49" },
          { label: "Watch", value: String(low), sub: `${money(mediumMrrCents, currency)} MRR at medium risk`, hint: "Customers with one small signal, like a new sign-up or a discount that ends next month." },
        ]}
      />
      <Panel className="pt-3">
        <PanelHeader
          title="Top 50 at risk"
          description="Highest score first. Points: payment failing 35 · card expired 25 or expiring 20 · kept by a discount that ends soon 25 · pause ending 20 · cancel attempt in 60 days 15 · downgrade 15 · new customer 10."
        />
        <DataTable
          caption="Customers at risk"
          testId="at-risk"
          initialSort={{ key: "score", dir: "desc" }}
          empty="Nobody is at risk right now."
          columns={[
            { key: "customer", label: "Customer" },
            { key: "score", label: "Risk", numeric: true },
            { key: "why", label: "Why", hideOnMobile: true, sortable: false },
            { key: "plan", label: "Plan", hideOnMobile: true },
            { key: "mrr", label: "MRR", numeric: true },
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
                    <span className="block max-w-[260px] truncate text-[12px] text-muted sm:hidden">{risk.reasons[0]?.label}</span>
                  </span>
                ),
                sort: (c.name || c.email || c.stripeId).toLowerCase(),
              },
              score: { node: <RiskMeter score={risk.score} level={risk.level} />, sort: risk.score },
              why: (
                <span className="flex max-w-[420px] flex-wrap gap-1">
                  {risk.reasons.map((r) => (
                    <Badge key={r.label} tone={r.points >= 25 ? "bad" : r.points >= 15 ? "warn" : "neutral"}>
                      {r.label}
                    </Badge>
                  ))}
                </span>
              ),
              plan: { node: <span className="text-fg-2">{c.plan ?? "–"}</span>, sort: c.plan ?? "" },
              mrr: { node: money(c.mrrCents, c.currency), sort: c.mrrCents },
            },
          }))}
        />
      </Panel>
    </>
  );
}
