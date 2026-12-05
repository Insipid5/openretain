import "server-only";
import { atRiskReport, cancelSessionsReport, customerReport, customersReport, failedPaymentsReport, metricsReport, whyReport, workspaceReport, type Args } from "@/lib/api/service";
import { ToolInputError, type JsonSchema, type McpTool } from "./protocol";
import { hasScope, type Scope } from "@/lib/api/tokens";

const RANGE = {
  range: { type: "string", enum: ["7", "30", "90", "365"], description: "Last 7, 30, 90 or 365 days ending now. Default 30." },
  from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "First day, YYYY-MM-DD (UTC). Use with to instead of range." },
  to: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Last day, YYYY-MM-DD, inclusive." },
};
const PAGE = {
  page: { type: "integer", minimum: 1, description: "Page, from 1. Default 1." },
  limit: { type: "integer", minimum: 1, maximum: 200, description: "Rows per page, 1-200. Default 50." },
};

const schema = (props: Record<string, unknown>, required?: string[]): JsonSchema => ({ type: "object", properties: props, ...(required ? { required } : {}), additionalProperties: false });

/** The read-only tools of the MCP server. Each returns the same JSON as the matching /api/v1 endpoint (docs/api.md). */
export const MCP_TOOLS: McpTool[] = [
  {
    name: "get_workspace",
    title: "Workspace",
    description: "The workspace this token reads and its reporting currency. Money in every other tool is in minor units (cents) of that currency.",
    inputSchema: schema({}),
    handler: async () => workspaceReport(),
  },
  {
    name: "get_metrics",
    title: "Retention metrics",
    description:
      "Cancel attempts, saves, cancellations, save rate, MRR kept and lost, failed and recovered payments for a range and the same-length period before, with the top survey answers and how each offer kind did. Rates are fractions (0.41 = 41%).",
    inputSchema: schema(RANGE),
    handler: async (args) => metricsReport(args),
  },
  {
    name: "explain_churn_change",
    title: "Why churn changed",
    description:
      "Explains what changed between the range and the period before, biggest effect on MRR first: cancel attempts, save rate, survey answers, offers, plans and payment recovery, each with a sentence and its MRR impact. Use these numbers rather than estimating.",
    inputSchema: schema(RANGE),
    handler: async (args) => whyReport(args),
  },
  {
    name: "list_at_risk_customers",
    title: "At-risk customers",
    description: "Customers most likely to churn next, highest score first, each with a 0-100 score, a level and the reasons (failing payment, expiring card, discount or pause ending, recent cancel attempt, downgrade, new customer).",
    inputSchema: schema({ ...PAGE, level: { type: "string", enum: ["risk", "high", "medium", "watch"], description: "risk (default): high and medium; watch: only a weak signal." } }),
    handler: async (args) => atRiskReport(args),
  },
  {
    name: "list_customers",
    title: "Customers",
    description: "Customers, most recently changed first. Search by name, email or Stripe id with q; filter by status.",
    inputSchema: schema({ q: { type: "string", maxLength: 80, description: "Part of a name, email or Stripe id." }, status: { type: "string", enum: ["active", "canceled", "past_due"] }, ...PAGE }),
    handler: async (args) => customersReport(args),
  },
  {
    name: "get_customer",
    title: "Customer",
    description: "One customer by id or Stripe id (cus_…): plan, MRR, status, churn-risk score with reasons, every cancel attempt with its answer and offer, failed payments and the timeline.",
    inputSchema: schema({ id: { type: "string", description: "The customer id from list_customers, or the Stripe customer id (cus_…)." } }, ["id"]),
    handler: async (args: Args) => {
      if (typeof args.id !== "string" && typeof args.id !== "number") throw new ToolInputError("Pass id: a customer id or a Stripe id (cus_…).");
      return customerReport(String(args.id));
    },
  },
  {
    name: "list_cancel_attempts",
    title: "Cancel attempts",
    description: "Every visit to a cancel flow in the range, newest first: the customer, the survey answer and written feedback, the offer shown and the outcome (saved, canceled, abandoned or open).",
    inputSchema: schema({ ...RANGE, outcome: { type: "string", enum: ["saved", "canceled", "abandoned", "open"] }, ...PAGE }),
    handler: async (args) => cancelSessionsReport(args),
  },
  {
    name: "list_failed_payments",
    title: "Failed payments",
    description: "Failed subscription payments in the range with their recovery status (open, recovered, lost), the recovery emails sent and the totals.",
    inputSchema: schema({ ...RANGE, status: { type: "string", enum: ["open", "recovered", "lost"] }, ...PAGE }),
    handler: async (args) => failedPaymentsReport(args),
  },
];

/** The scope each tool needs: aggregate tools need metrics:read, tools that name customers need customers:read. */
export const MCP_TOOL_SCOPES: Record<string, Scope> = {
  get_workspace: "metrics:read",
  get_metrics: "metrics:read",
  explain_churn_change: "metrics:read",
  list_at_risk_customers: "customers:read",
  list_customers: "customers:read",
  get_customer: "customers:read",
  list_cancel_attempts: "customers:read",
  list_failed_payments: "customers:read",
};

/** The tools a token with these scopes sees and may call (a tool it lacks the scope for is unknown to it). */
export const toolsFor = (scopes: readonly Scope[]) => MCP_TOOLS.filter((t) => hasScope(scopes, MCP_TOOL_SCOPES[t.name] ?? "customers:read"));
