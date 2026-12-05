import { CircleCheck, CircleX, Inbox, TriangleAlert, Webhook } from "lucide-react";
import Link from "next/link";
import { brand } from "@/config/brand";
import { ReplayButton, RetryDeliveryButton, StripeImportButtons } from "@/components/platform-forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Pager } from "@/components/ui/pager";
import { Notice, Panel, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { outgoingWebhooks, replayedEvent, scheduledJobsView, setupChecks, stripeImportData, webhookLog, WEBHOOK_FILTERS, type CheckStatus } from "@/lib/data";
import type { JobState } from "@/lib/jobs";
import { fmtDateTime, integer, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data health" };

const ICON: Record<CheckStatus, { icon: typeof CircleCheck; cls: string; label: string }> = {
  ok: { icon: CircleCheck, cls: "text-good", label: "OK" },
  warn: { icon: TriangleAlert, cls: "text-warn", label: "Check" },
  bad: { icon: CircleX, cls: "text-bad", label: "Missing" },
};

/** "in 4 min", "in 2 h", "now". */
function inTime(at: Date, now: Date): string {
  const m = Math.round((at.getTime() - now.getTime()) / 60_000);
  if (m <= 0) return "on the next run";
  return m < 60 ? `in ${m} min` : `in ${Math.round(m / 60)} h`;
}

const JOB_STATE: Record<JobState, { tone: "good" | "warn" | "bad" | "neutral"; label: string }> = {
  ok: { tone: "good", label: "OK" },
  running: { tone: "neutral", label: "Running" },
  late: { tone: "warn", label: "Late" },
  never: { tone: "warn", label: "Never ran" },
  failing: { tone: "bad", label: "Failed" },
};

/** "1.2 s", "340 ms", "2 min". */
function duration(ms: number | null): string {
  if (ms === null) return "–";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}

const FILTER_LABEL: Record<string, string> = {
  all: "All",
  failed: "Failed",
  processed: "Processed",
  ignored: "Ignored",
};

export default async function DataHealthPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; replayed?: string }> }) {
  const v = await requireViewer();
  const sp = await searchParams;
  const status = (WEBHOOK_FILTERS as readonly string[]).includes(sp.status ?? "") ? sp.status! : "all";
  const [checks, log, replayed, imp, out, jobs] = await Promise.all([
    setupChecks(),
    webhookLog(status, Number(sp.page) || 1),
    sp.replayed ? replayedEvent(Number(sp.replayed)) : null,
    stripeImportData(),
    outgoingWebhooks(),
    scheduledJobsView(),
  ]);
  const problems = checks.filter((c) => c.status !== "ok").length;
  const now = new Date();
  const href = (s: string, p = 1) => {
    const q = new URLSearchParams();
    if (s !== "all") q.set("status", s);
    if (p > 1) q.set("page", String(p));
    const qs = q.toString();
    return `/data-health${qs ? `?${qs}` : ""}#events`;
  };

  return (
    <>
      <PageHeader
        editable
        title="Data health"
        description="What could make OpenRetain miss a failed payment or a cancellation: setup that is missing, and every Stripe event with what happened to it."
      />
      <div className="grid gap-5">
        <Panel>
          <PanelHeader
            title="Setup checks"
            description={problems ? `${problems} of ${checks.length} need a look. Each links to where it is fixed.` : "Everything is set up."}
            actions={
              <Badge tone={problems ? "warn" : "good"} dot>
                {problems ? `${problems} to fix` : "All good"}
              </Badge>
            }
          />
          <ul className="grid border-t border-border md:grid-cols-2" data-testid="setup-checks">
            {checks.map((c) => {
              const I = ICON[c.status];
              return (
                <li key={c.id} className="flex min-w-0 gap-3 border-b border-border px-5 py-3.5 md:odd:border-r md:odd:last:col-span-2 md:odd:last:border-r-0" data-check={c.id} data-status={c.status}>
                  <I.icon className={cn("mt-0.5 size-[18px] shrink-0", I.cls)} aria-label={I.label} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-fg">{c.label}</p>
                    <p className="mt-0.5 text-[13px] leading-snug text-muted [overflow-wrap:anywhere]">{c.detail}</p>
                    {c.fix ? (
                      c.fix.href.startsWith("/") ? (
                        <Link
                          href={c.fix.href}
                          className="mt-1.5 inline-block text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current"
                        >
                          {c.fix.label} →
                        </Link>
                      ) : (
                        <a
                          href={c.fix.href}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-block text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current"
                        >
                          {c.fix.label} ↗
                        </a>
                      )
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel id="jobs" className="scroll-mt-6" data-testid="scheduled-jobs">
          <PanelHeader
            title="Scheduled jobs"
            description={`What each call of /api/cron ran, install-wide. One run at a time: a call while another runs is skipped. A job that fails is shown here and the jobs after it still run; a job with no run for ${jobs.staleHours} hours is late (JOB_STALE_HOURS). /api/health/jobs answers 503 then, for an uptime monitor.`}
          />
          <DataTable
            caption="Scheduled jobs"
            initialSort={null}
            testId="jobs-table"
            empty={{ title: "No job yet", children: "Schedule POST /api/cron every hour.", icon: <Inbox /> }}
            columns={[
              { key: "job", label: "Job" },
              { key: "state", label: "Status", width: "120px" },
              { key: "last", label: "Last run", hideOnMobile: true, wrap: true },
              { key: "duration", label: "Took", numeric: true, width: "88px", hideOnMobile: true },
              { key: "day", label: "Last 24 h", numeric: true, width: "120px", hideOnMobile: true },
            ]}
            rows={jobs.jobs.map((j) => ({
              id: j.job,
              cells: {
                job: (
                  <span className="grid justify-items-start">
                    <span className="text-fg">{j.label}</span>
                    <code className="text-[11.5px] text-muted">{j.job}</code>
                    {/* Below 640px the run columns are hidden: their gist goes under the name. */}
                    <span className="text-[11.5px] text-muted sm:hidden">
                      {j.lastStartedAt ? fmtDateTime(j.lastStartedAt, now) : "Never"} · {j.runs24h} in 24 h{j.failures24h ? `, ${j.failures24h} failed` : ""}
                    </span>
                  </span>
                ),
                state: {
                  node: (
                    <Badge tone={JOB_STATE[j.state].tone} dot>
                      {JOB_STATE[j.state].label}
                    </Badge>
                  ),
                  sort: j.state,
                },
                last: (
                  <span className={cn("leading-snug [overflow-wrap:anywhere]", j.state === "failing" ? "text-bad" : "text-fg-2")} data-job-state={j.state}>
                    {j.lastStartedAt ? fmtDateTime(j.lastStartedAt, now) : "Never"}
                    {j.state === "failing" && j.lastError ? <span className="block text-[12px]">{j.lastError}</span> : null}
                  </span>
                ),
                duration: { node: <span className="num">{duration(j.lastDurationMs)}</span>, sort: j.lastDurationMs ?? -1 },
                day: { node: <span className="num">{`${j.runs24h} run${j.runs24h === 1 ? "" : "s"}${j.failures24h ? `, ${j.failures24h} failed` : ""}`}</span>, sort: j.failures24h },
              },
            }))}
          />
        </Panel>

        <Panel id="import" className="scroll-mt-6" data-testid="stripe-import">
          <PanelHeader
            title="Stripe customer import"
            description="Every Stripe customer with a live subscription, with plan, MRR, card expiry, pause and discount: the at-risk list and the lifecycle emails cover them all, not only customers seen in a cancel flow or a failed payment. A full pass runs daily from the scheduled job, about 20 seconds per run (up to about 1,000 customers); webhooks keep it current in between."
          />
          <div className="grid gap-3 px-5 pb-5 text-[13.5px] text-fg-2">
            <p data-testid="import-status">
              {!imp.connected
                ? "Waiting for the Stripe key (Connections)."
                : imp.inProgress
                  ? `Import in progress: ${integer(imp.synced)} customers so far.`
                  : imp.lastFullAt
                    ? `Last full pass ${relativeTime(imp.lastFullAt)}: ${integer(imp.synced)} customers with a subscription.`
                    : "Not imported yet."}{" "}
              {integer(imp.customers)} customers known in this workspace.
              {imp.lean ? (
                <span className="mt-1 block text-warn" data-testid="import-lean">
                  Stripe is slow for this account, so this pass imports without card expiry: card-expiry emails and the expiring-card risk reason miss the
                  customers it adds until the next full pass.
                </span>
              ) : null}
              {imp.lastError ? <span className="mt-1 block text-bad">Last run failed: {imp.lastError}</span> : null}
            </p>
            {imp.canEdit && imp.connected ? <StripeImportButtons /> : null}
          </div>
        </Panel>

        <Panel id="reconcile" className="scroll-mt-6" data-testid="reconcile">
          <PanelHeader
            title="Billing reconciliation"
            description="What OpenRetain holds against what Stripe says now, as a CSV: each customer's status, plan, MRR, pause and discount; whether recent cancellations, discounts and pauses show on the subscription; and whether open failed payments are still open in Stripe. Reads Stripe and changes nothing. The 100 most relevant customers per download (open failed payments and recent cancel-flow decisions first)."
          />
          <div className="grid gap-2 px-5 pb-5 text-[13.5px] text-fg-2">
            {!imp.connected ? (
              <p>Waiting for the Stripe key (Connections).</p>
            ) : imp.canEdit ? (
              <p>
                <a href="/api/reconcile" download className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  Download the reconciliation CSV
                </a>{" "}
                (takes up to a minute).{" "}
                <a href={`${brand.repo}/blob/main/docs/reconciliation.md`} target="_blank" rel="noreferrer" className="underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  What each check means ↗
                </a>
              </p>
            ) : (
              <p>Owners and admins can download it.</p>
            )}
          </div>
        </Panel>

        <Panel id="events" className="scroll-mt-6">
          <PanelHeader
            title="Stripe webhook events"
            description={`Last 7 days: ${integer(log.week.processed)} processed, ${integer(log.week.ignored)} ignored (event types OpenRetain does not use), ${integer(log.week.failed)} failed. A failed event keeps its payload so it can be replayed; Stripe also retries it for three days.`}
          />
          {replayed ? (
            <div className="px-5 pb-3">
              <Notice tone="good" role="status" data-testid="replayed">
                <CircleCheck aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  Replayed <code>{replayed.type}</code> ({replayed.eventId}): {replayed.result ?? "done"}.
                </span>
              </Notice>
            </div>
          ) : null}
          <nav aria-label="Filter events" className="flex flex-wrap gap-1.5 px-5 pb-3">
            {WEBHOOK_FILTERS.map((f) => (
              <Link
                key={f}
                href={href(f)}
                aria-current={status === f ? "true" : undefined}
                className={cn(
                  "inline-flex h-8 items-center rounded-full border px-3 text-[13px] font-medium",
                  status === f ? "border-fg bg-fg text-bg" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:text-fg",
                )}
              >
                {FILTER_LABEL[f]}
                {f === "failed" && log.week.failed ? <span className="ml-1.5 num">{log.week.failed}</span> : null}
              </Link>
            ))}
          </nav>
          <DataTable
            caption="Stripe webhook events"
            initialSort={null}
            testId="webhook-log"
            empty={
              status === "all"
                ? {
                    title: "No Stripe event yet",
                    children: "Add the endpoint from Install in Stripe and send a test event; it shows up here within seconds.",
                    icon: <Webhook />,
                  }
                : {
                    title: `No ${FILTER_LABEL[status]!.toLowerCase()} events`,
                    children: "Nothing in the log matches this filter.",
                    icon: <Inbox />,
                  }
            }
            columns={[
              // Below a 896px box the date moves under the event, so Event, Status, Result, Tries and Replay fit.
              { key: "at", label: "Received", width: "12%", hideBelow: "4xl" },
              { key: "type", label: "Event", width: "30%" },
              { key: "status", label: "Status", width: "120px" },
              { key: "result", label: "Result", hideOnMobile: true, wrap: true },
              { key: "tries", label: "Tries", numeric: true, hideOnMobile: true, width: "64px" },
              { key: "action", label: "", sortable: false, align: "right", width: "120px", hideOnMobile: true },
            ]}
            rows={log.rows.map((e) => ({
              id: e.id,
              cells: {
                at: {
                  node: <span className="text-muted">{fmtDateTime(e.receivedAt, now)}</span>,
                  sort: e.receivedAt.getTime(),
                },
                type: {
                  node: (
                    <span className="grid min-w-[11rem] justify-items-start @lg:min-w-[13.75rem]">
                      {/* Breaks only after a dot, never inside a word. */}
                      <code className="text-[12px] whitespace-normal text-fg">
                        {e.type.split(".").map((part, i, all) => (
                          <span key={i}>
                            {part}
                            {i < all.length - 1 ? (
                              <>
                                .<wbr />
                              </>
                            ) : null}
                          </span>
                        ))}
                      </code>
                      <span className="max-w-full truncate text-[11.5px] text-muted" title={e.eventId}>
                        {e.eventId}
                      </span>
                      <span className="text-[11.5px] text-muted @4xl:hidden">{fmtDateTime(e.receivedAt, now)}</span>
                      {e.error || e.result ? (
                        <span className={cn("mt-0.5 text-[12px] leading-snug whitespace-normal sm:hidden", e.error ? "text-bad" : "text-fg-2")}>{e.error ?? e.result}</span>
                      ) : null}
                    </span>
                  ),
                  sort: e.type,
                },
                status: {
                  node: (
                    <span className="grid justify-items-start gap-1.5">
                      <Badge tone={e.status === "failed" ? "bad" : e.status === "processed" ? "good" : "neutral"} dot>
                        {e.status === "failed" ? "Failed" : e.status === "processed" ? "Processed" : "Ignored"}
                      </Badge>
                      {e.status === "failed" && e.hasPayload && v.canEdit ? (
                        <span className="sm:hidden">
                          <ReplayButton id={e.id} type={e.type} status={status} />
                        </span>
                      ) : null}
                    </span>
                  ),
                  sort: e.status,
                },
                result: (
                  <span className={cn("min-w-[6.5rem] leading-snug [overflow-wrap:anywhere]", e.error ? "text-bad" : "line-clamp-3 text-fg-2")} title={e.error ?? e.result ?? undefined}>
                    {e.error ?? e.result ?? "–"}
                    {e.replayStatus ? <span className="text-muted"> · replayed {e.replayStatus === "ok" ? "OK" : "and failed"}</span> : null}
                  </span>
                ),
                tries: e.attempts,
                action:
                  e.status === "failed" && e.hasPayload ? (
                    v.canEdit ? (
                      <ReplayButton id={e.id} type={e.type} status={status} />
                    ) : (
                      <span className="text-[12px] text-muted">Replayable</span>
                    )
                  ) : e.replayStatus === "ok" ? (
                    <Badge tone="good">Replayed</Badge>
                  ) : null,
              },
            }))}
          />
          <Pager page={log.page} pageSize={log.pageSize} total={log.total} href={(p) => href(status, p)} />
        </Panel>

        {out.connected || out.rows.length ? (
          <Panel id="outgoing" className="scroll-mt-6" data-testid="outgoing-webhooks">
            <PanelHeader
              title="Outgoing webhooks"
              description="Saves, cancellations and recoveries sent to your endpoint (Connections › Webhook). A try without a 2xx answer is retried by the scheduled job after 1, 4, 16 and 64 minutes, about 4 hours, then every 12 hours, 8 tries in all. Each try carries the same body and an X-OpenRetain-Delivery id."
            />
            <DataTable
              caption="Outgoing webhooks"
              initialSort={null}
              testId="delivery-log"
              empty={{ title: "Nothing sent yet", children: "The first save, cancellation or recovery is sent here.", icon: <Webhook /> }}
              columns={[
                { key: "at", label: "Created", width: "16%", hideBelow: "3xl" },
                { key: "type", label: "Message", width: "26%" },
                { key: "status", label: "Status", width: "130px" },
                { key: "last", label: "Last answer", hideOnMobile: true, wrap: true },
                { key: "tries", label: "Tries", numeric: true, width: "64px" },
                { key: "action", label: "", sortable: false, align: "right", width: "130px", hideOnMobile: true },
              ]}
              rows={out.rows.map((d) => ({
                id: d.id,
                cells: {
                  at: { node: <span className="text-muted">{fmtDateTime(d.createdAt, now)}</span>, sort: d.createdAt.getTime() },
                  type: <code className="text-[12px] text-fg">{d.type}</code>,
                  status: {
                    node: (
                      <Badge tone={d.status === "delivered" ? "good" : d.status === "failed" ? "bad" : "warn"} dot>
                        {d.status === "delivered" ? "Delivered" : d.status === "failed" ? "Gave up" : "Retrying"}
                      </Badge>
                    ),
                    sort: d.status,
                  },
                  last: (
                    <span className={cn("leading-snug [overflow-wrap:anywhere]", d.lastError ? "text-bad" : "text-fg-2")}>
                      {d.lastError ?? (d.lastStatus ? `HTTP ${d.lastStatus}` : "–")}
                      {d.status === "pending" && d.nextAttemptAt ? <span className="text-muted"> · next try {inTime(d.nextAttemptAt, now)}</span> : null}
                    </span>
                  ),
                  tries: d.attempts,
                  action: d.status !== "delivered" && out.canEdit ? <RetryDeliveryButton id={d.id} type={d.type} /> : null,
                },
              }))}
            />
          </Panel>
        ) : null}
      </div>
    </>
  );
}
