/**
 * A small Model Context Protocol server core: JSON-RPC 2.0 with initialize, ping,
 * tools/list and tools/call. Shared by the streamable HTTP endpoint (/api/mcp) and,
 * through it, by the stdio bridge (bin/openretain-mcp.mjs). Tools are read-only.
 * From OpenMargin (same author, AGPL-3.0).
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export interface JsonSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface ServerInfo {
  name: string;
  version: string;
  instructions?: string;
}

type Id = string | number | null;
export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: Id; result: unknown }
  | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string; data?: unknown } };

/** Largest JSON-RPC batch answered: each message can run several database queries. */
export const MAX_BATCH = 20;

/** An error whose message is safe and useful to show to the calling model (bad arguments). */
export class ToolInputError extends Error {}

export const ERRORS = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 } as const;

const error = (id: Id, code: number, message: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

function isRequest(msg: unknown): msg is JsonRpcRequest {
  if (!msg || typeof msg !== "object") return false;
  const m = msg as Record<string, unknown>;
  return m.jsonrpc === "2.0" && typeof m.method === "string" && (m.params === undefined || (typeof m.params === "object" && m.params !== null));
}

/** Handles one JSON-RPC message. Returns null for notifications (nothing to answer). */
export async function handleMcpMessage(msg: unknown, tools: readonly McpTool[], info: ServerInfo): Promise<JsonRpcResponse | null> {
  if (!isRequest(msg)) {
    const id = msg && typeof msg === "object" && "id" in msg ? ((msg as { id: Id }).id ?? null) : null;
    return error(id, ERRORS.invalidRequest, "Invalid JSON-RPC request");
  }
  const isNotification = msg.id === undefined;
  if (isNotification) return null;
  const id = msg.id ?? null;
  const params = msg.params ?? {};

  switch (msg.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: info.name, version: info.version },
          ...(info.instructions ? { instructions: info.instructions } : {}),
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } })),
        },
      };
    case "tools/call": {
      const name = params.name;
      const tool = tools.find((t) => t.name === name);
      if (!tool) return error(id, ERRORS.invalidParams, `Unknown tool: ${String(name)}`);
      const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {};
      try {
        const data = await tool.handler(args);
        return {
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false },
        };
      } catch (err) {
        // Tool errors go back to the model as a result, so it can correct its arguments.
        // Only input errors are echoed; anything else (database, internal) stays in the server log.
        const expected = err instanceof ToolInputError || (err instanceof Error && (err.name === "ApiInputError" || err.name === "ApiNotFoundError"));
        if (!expected) console.error("[mcp]", err);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: expected ? (err as Error).message : "The tool failed. See the server log." }], isError: true } };
      }
    }
    default:
      return error(id, ERRORS.methodNotFound, `Method not found: ${msg.method}`);
  }
}

/** Handles a parsed request body: one message or a batch (older protocol versions). */
export async function handleMcpBody(body: unknown, tools: readonly McpTool[], info: ServerInfo): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    if (body.length === 0) return error(null, ERRORS.invalidRequest, "Empty batch");
    if (body.length > MAX_BATCH) return error(null, ERRORS.invalidRequest, `Batch too large (at most ${MAX_BATCH} messages)`);
    const out = (await Promise.all(body.map((m) => handleMcpMessage(m, tools, info)))).filter((r): r is JsonRpcResponse => r !== null);
    return out.length ? out : null;
  }
  return handleMcpMessage(body, tools, info);
}
