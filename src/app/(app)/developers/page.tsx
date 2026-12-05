import { KeyRound } from "lucide-react";
import { headers } from "next/headers";
import { CreateTokenForm, RevokeTokenButton } from "@/components/platform-forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { CodeBox } from "@/components/ui/code-box";
import { DataTable } from "@/components/ui/data-table";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { Steps } from "@/components/ui/steps";
import { DEMO_API_TOKEN, parseScopes, SCOPE_LABELS } from "@/lib/api/tokens";
import { requireViewer } from "@/lib/auth";
import { listApiTokens } from "@/lib/data";
import { fmtDateTime, relativeTime } from "@/lib/format";
import { MCP_TOOLS } from "@/lib/mcp/tools";
import { publicOrigin } from "@/lib/public-url";

export const dynamic = "force-dynamic";
export const metadata = { title: "API & MCP" };

const ENDPOINTS: [string, string][] = [
  ["GET /api/v1/workspace", "The workspace the token reads and its reporting currency"],
  ["GET /api/v1/metrics", "Saves, cancellations, save rate, MRR kept and lost, recovered payments, top answers and offers, against the period before"],
  ["GET /api/v1/why", "Why churn changed: drivers in sentences, biggest MRR effect first"],
  ["GET /api/v1/customers", "Customers, newest change first (?q=, ?status=active|canceled|past_due)"],
  ["GET /api/v1/customers/:id", "One customer by id or Stripe id: risk score, cancel attempts, failed payments, timeline"],
  ["GET /api/v1/at-risk", "Customers most likely to churn next, with their reasons"],
  ["GET /api/v1/cancel-flows", "Every visit to a cancel flow: answer, feedback, offer, outcome (?outcome=)"],
  ["GET /api/v1/failed-payments", "Failed payments and their recovery (?status=open|recovered|lost)"],
  ["POST /api/mcp", "MCP server (streamable HTTP, JSON-RPC): the same data as tools for AI assistants"],
];

export default async function DevelopersPage() {
  const v = await requireViewer();
  const demo = v.kind === "demo";
  const [tokens, origin] = await Promise.all([listApiTokens(), headers().then(publicOrigin)]);
  const token = demo ? DEMO_API_TOKEN : "$OPENRETAIN_TOKEN";
  const now = new Date();
  const curl = `curl -H "Authorization: Bearer ${token}" \\
  "${origin}/api/v1/metrics?range=30"

curl -H "Authorization: Bearer ${token}" \\
  "${origin}/api/v1/at-risk?limit=10"

curl -H "Authorization: Bearer ${token}" \\
  "${origin}/api/v1/cancel-flows?range=7&outcome=canceled&page=2"`;
  const mcpCurl = `curl -X POST "${origin}/api/mcp" \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
  const claudeCode = `claude mcp add --transport http openretain ${origin}/api/mcp \\
  --header "Authorization: Bearer ${demo ? DEMO_API_TOKEN : "or_…"}"`;
  const desktop = JSON.stringify(
    { mcpServers: { openretain: { command: "node", args: ["/path/to/openretain/bin/openretain-mcp.mjs"], env: { OPENRETAIN_URL: origin, OPENRETAIN_TOKEN: demo ? DEMO_API_TOKEN : "or_…" } } } },
    null,
    2,
  );
  const remote = JSON.stringify({ mcpServers: { openretain: { url: `${origin}/api/mcp`, headers: { Authorization: `Bearer ${demo ? DEMO_API_TOKEN : "or_…"}` } } } }, null, 2);

  return (
    <>
      <PageHeader
        editable
        title="API & MCP"
        description="Access to this workspace's retention numbers for scripts, dashboards and AI assistants. A token reads one workspace, aggregate metrics only unless you give it customer-level reads; it cannot change settings, send emails or see keys."
      />
      <div className="grid gap-5">
        <Panel>
          <PanelHeader
            title="Tokens"
            description={
              demo
                ? "Sample tokens of a real install. The demo has one public token instead, which reads only this demo's generated data."
                : "Only a SHA-256 hash is stored, so a token is shown once, when you create it. A token stops working when it is revoked or when the person who made it is no longer an owner or admin."
            }
          />
          <PanelBody className="grid gap-4">
            {demo ? (
              <Notice tone="neutral" data-testid="demo-token">
                <KeyRound aria-hidden />
                <span>
                  Try the API on this demo with the token <code className="font-semibold text-fg">{DEMO_API_TOKEN}</code>. It works only on the demo; your own install creates its tokens here.
                </span>
              </Notice>
            ) : v.canEdit ? (
              <CreateTokenForm origin={origin} />
            ) : null}
          </PanelBody>
          <DataTable
            caption="API tokens"
            initialSort={null}
            pageSize={10}
            testId="token-table"
            empty={{ title: "No tokens yet", children: v.canEdit ? "Create one above for each script or assistant, so you can revoke them one by one." : "Owners and admins create tokens.", icon: <KeyRound /> }}
            columns={[
              { key: "name", label: "Name", width: "24%", wrap: true },
              { key: "prefix", label: "Token", width: "15%", hideOnMobile: true },
              { key: "by", label: "Created by", hideBelow: "2xl" },
              { key: "created", label: "Created", hideBelow: "xl", align: "right" },
              { key: "used", label: "Last used", align: "right" },
              { key: "state", label: "", sortable: false, align: "right", width: "120px" },
            ]}
            rows={tokens.map((t) => ({
              id: t.id,
              cells: {
                name: {
                  node: (
                    <span className="grid min-w-0">
                      <span className="font-medium text-fg [overflow-wrap:anywhere]">{t.name}</span>
                      <span className="text-[11.5px] text-muted" data-testid="token-scopes-cell">
                        {parseScopes(t.scopes)
                          .map((s) => SCOPE_LABELS[s])
                          .join(" · ")}
                      </span>
                      {/* On phones the Token column is hidden; its prefix goes under the name. */}
                      <code className="justify-self-start text-[11.5px] text-muted sm:hidden">{t.prefix}…</code>
                    </span>
                  ),
                  sort: t.name.toLowerCase(),
                },
                prefix: <code className="text-[12px] text-fg-2">{t.prefix}…</code>,
                by: <span className="text-fg-2">{t.createdBy ?? "–"}</span>,
                created: { node: <span className="text-muted">{fmtDateTime(t.createdAt, now)}</span>, sort: t.createdAt.getTime() },
                used: { node: <span className="text-muted">{t.lastUsedAt ? relativeTime(t.lastUsedAt, now) : "Never"}</span>, sort: t.lastUsedAt?.getTime() ?? 0 },
                state: t.revokedAt ? (
                  <Badge tone="bad">Revoked</Badge>
                ) : v.canEdit ? (
                  <RevokeTokenButton id={t.id} name={t.name} />
                ) : (
                  <Badge tone="good" dot>
                    Active
                  </Badge>
                ),
              },
            }))}
          />
        </Panel>

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <Panel>
            <PanelHeader
              title="REST endpoints"
              description="Send Authorization: Bearer or_… . Ranges: ?range=7|30|90|365 or ?from=YYYY-MM-DD&to=YYYY-MM-DD. Lists take ?page= and ?limit= (up to 200). Money is in cents with its currency. Errors are JSON with an error field."
            />
            {/* A list rather than a table: a path never breaks inside a word, and on phones the description goes under it. */}
            <ul className="grid border-t border-border" aria-label="API endpoints" data-testid="endpoints">
              {ENDPOINTS.map(([path, what]) => {
                const [method, url] = path.split(" ");
                return (
                  <li key={path} className="grid gap-x-5 gap-y-0.5 border-b border-dashed border-border px-5 py-2.5 text-[13px] last:border-b-0 sm:grid-cols-[17rem_minmax(0,1fr)] max-sm:px-4">
                    <code className="self-start justify-self-start text-[12px] whitespace-nowrap text-fg">
                      <span className="inline-block w-10 font-semibold text-muted">{method}</span> {url}
                    </code>
                    <span className="text-fg-2">{what}</span>
                  </li>
                );
              })}
            </ul>
            <PanelBody className="grid gap-3 pt-4">
              <CodeBox code={curl} label="curl examples" lang="curl" testId="curl-example" />
              <p className="text-[12.5px] text-muted">
                {`Rate limit: ${process.env.API_RATE_LIMIT || 120} requests a minute per address and per token (429 with Retry-After). The full reference with example responses is docs/api.md.`}
              </p>
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader title="MCP server" description={`Ask Claude or another assistant about your churn. Tools: ${MCP_TOOLS.map((t) => t.name).join(", ")}. All read-only, with the same token.`} />
            <PanelBody>
              <Steps
                label="Add OpenRetain to an assistant"
                className="gap-6"
                items={[
                  { title: "Claude Code", body: <CodeBox code={claudeCode} label="Claude Code command" lang="Shell" /> },
                  {
                    title: "Claude Desktop and other stdio clients",
                    body: (
                      <>
                        <p className="text-[13px] text-fg-2">
                          The bridge in <code>bin/openretain-mcp.mjs</code> (no dependencies) forwards each message to this server. Add it to <code>claude_desktop_config.json</code>:
                        </p>
                        <CodeBox code={desktop} label="Claude Desktop config" lang="JSON" wrap={false} />
                      </>
                    ),
                  },
                  { title: "Cursor, Windsurf and clients with remote servers", body: <CodeBox code={remote} label="Remote MCP config" lang="JSON" wrap={false} /> },
                  { title: "Check it by hand", body: <CodeBox code={mcpCurl} label="MCP tools/list" lang="curl" /> },
                ]}
              />
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}
