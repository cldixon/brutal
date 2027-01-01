import {
  AgentInput,
  type Context,
  cutText,
  METADATA_LIMITS,
  type ReportInput,
  TEXT_LIMITS,
  TOOL_DESCRIPTION,
  TOOL_NAME,
  TOOL_NOT_RECORDED,
  TOOL_VERSION,
  type ToolCall,
  type ToolWording,
  toolAck,
  toolDefinition,
  toolDescription,
} from "@brutal-ai/schema";

/**
 * The TypeScript SDK. Two ways in:
 *
 * In an MCP server or tool you publish, so the agents using it can report problems with it:
 *
 *   const brutal = createBrutal({ endpoint, ingestKey, context: () => ({ app_version }) });
 *   const feedback = brutal.mcpTool({ product: "Acme", guidance: "A 409 is normal: retry." });
 *   if (feedback) server.registerTool(feedback.name, feedback.config, feedback.handler);
 *
 * `await brutal.check()` says whether the address and the key work, without filing a report. Or
 * a tool of your own around `await brutal.report({ kind, title, summary })`.
 *
 * In an agent you build: give it the `report_feedback` tool and wrap its other tools, so every
 * report arrives with the recent calls attached.
 *
 *   const convo = brutal.conversation(conversationId);
 *   const search = convo.wrap("search_parts", searchParts);
 *   tools: [brutal.anthropicTool(), …]; on a report_feedback call: await convo.handle(input)
 *
 * Other shapes: openaiTool, openaiResponsesTool, bedrockTool, aiSdkTool, mastraTool, langchainTool.
 *
 * Without an endpoint and a key it is off: `enabled` is false, `mcpTool` gives null and nothing is
 * sent. On or off, no method here throws at the agent or takes longer than `timeoutMs`.
 */

export {
  AgentInput,
  type Context,
  IMPACTS,
  type Impact,
  KINDS,
  type Kind,
  type Metadata,
  type ReportInput,
  TOOL_DESCRIPTION,
  TOOL_NAME,
  TOOL_NOT_RECORDED,
  TOOL_VERSION,
  type ToolCall,
  type ToolWording,
  toolDescription,
} from "@brutal-ai/schema";

export interface BrutalOptions {
  /** Your Brutal instance's address, e.g. https://brutal.example.com. Without a valid one, Brutal is off. */
  endpoint?: string;
  /** A project's ingest key: it can only file reports. Without it, Brutal is off. */
  ingestKey?: string;
  /** Context added to every report: app version, branch, environment, model, metadata. */
  context?: () => Partial<Context>;
  /** Last chance to scrub a report before it leaves the app; return null to drop it. */
  redact?: (report: ReportInput) => ReportInput | null;
  /** How many recent tool calls to keep per conversation (default 20). */
  maxRecentCalls?: number;
  /** Characters kept of each recorded call's args and result (default 2000). */
  maxFieldChars?: number;
  /** How long a report may take before it is given up on (default 3000 ms). */
  timeoutMs?: number;
  /**
   * Told when a report could not be delivered, or when only one of `endpoint` and `ingestKey` is
   * set, or the endpoint is not a URL. Never thrown to the agent. By default it logs to console.error; pass `() => {}` to not.
   */
  onError?: (error: unknown) => void;
  fetch?: typeof fetch;
}

/** Whether the address and the key work, from `check()`. */
export interface CheckResult {
  /** Whether a report would be accepted. */
  ok: boolean;
  /** The key's kind. `read` also files reports, but can read them too: use an ingest key instead. */
  kind: "ingest" | "read" | null;
  /** What is wrong, for a person to read; null when `ok`. Never holds the key. */
  reason: string | null;
}

/** What became of a report. */
export interface ReportResult {
  /** Whether it was stored. */
  stored: boolean;
  /** The stored report's id. */
  id: string | null;
  /** The line to give back to the agent, true either way. */
  message: string;
}

export interface McpToolOptions<Extra = unknown> extends ToolWording {
  /** The tool's name (default `report_feedback`). */
  name?: string;
  /**
   * Your own wording, in place of Brutal's; `product`, `recipient` and `guidance`
   * are then not added to it.
   */
  description?: string;
  /** Fields the agent isn't asked for, such as `tool_input` where inputs are your users' data. */
  omit?: OptionalField[];
  /**
   * Context for one call, from the second argument the MCP SDK gives a handler: an opaque
   * `user_id` for the caller, for instance.
   */
  context?: (extra: Extra) => Partial<Context>;
}

/** The agent's fields that a report can do without. */
export type OptionalField = Exclude<keyof AgentInput, "kind" | "title" | "summary">;

/** How many conversations' buffers are kept; the least recently used goes first. */
const MAX_CONVERSATIONS = 1000;
/** The package's version, put in when it is built (scripts/pack.ts). */
declare const BRUTAL_SDK_VERSION: string | undefined;
const SDK_VERSION = typeof BRUTAL_SDK_VERSION === "undefined" ? "dev" : BRUTAL_SDK_VERSION;

export function createBrutal(options: BrutalOptions) {
  const maxCalls = options.maxRecentCalls ?? 20;
  const maxChars = options.maxFieldChars ?? 2000;
  const timeoutMs = options.timeoutMs ?? 3000;
  const doFetch = options.fetch ?? fetch;
  const address = options.endpoint?.trim() ?? "";
  const endpoint = baseUrl(address);
  const ingestKey = options.ingestKey?.trim() ?? "";
  const enabled = Boolean(endpoint && ingestKey);
  /** Why Brutal is off. The address is not in it: someone may have put the key there. */
  const offReason = !address
    ? "endpoint is not set."
    : !endpoint
      ? "endpoint is not an http or https URL, such as https://brutal.example.com."
      : "ingestKey is not set.";
  const buffers = new Map<string, ToolCall[]>();

  const clip = (value: unknown): unknown => {
    if (value === undefined) return undefined;
    const text = typeof value === "string" ? value : safeJson(value);
    return text.length > maxChars ? `${text.slice(0, maxChars)}… (${text.length} chars)` : value;
  };

  function bufferFor(conversationId: string): ToolCall[] {
    let buffer = buffers.get(conversationId);
    if (buffer) {
      buffers.delete(conversationId); // Re-insert, so the Map's order is least recently used first.
    } else {
      buffer = [];
      if (buffers.size >= MAX_CONVERSATIONS) {
        const oldest = buffers.keys().next().value;
        if (oldest !== undefined) buffers.delete(oldest);
      }
    }
    buffers.set(conversationId, buffer);
    return buffer;
  }

  function record(conversationId: string, call: ToolCall): void {
    const buffer = bufferFor(conversationId);
    buffer.push({
      ...call,
      args: clip(call.args),
      result: clip(call.result),
      error: call.error?.slice(0, maxChars),
      at: call.at ?? new Date().toISOString(),
    });
    if (buffer.length > maxCalls) buffer.splice(0, buffer.length - maxCalls);
  }

  /** Says what went wrong, to `onError` or the log. The report's text is not in it. */
  function failed(error: unknown): void {
    try {
      if (options.onError) options.onError(error);
      else console.error("brutal: feedback was not delivered:", error);
    } catch {
      // A failing onError must not reach the agent either.
    }
  }

  if (!enabled && (address || ingestKey)) failed(new Error(`Brutal is off: ${offReason}`));

  /**
   * Whether the address and the key work, without filing anything: for a status command, a deploy
   * or a start-up log. Needs an instance on 0.6.4 or later. Never rejects, and doesn't call
   * `onError`.
   */
  async function check(): Promise<CheckResult> {
    const no = (reason: string): CheckResult => ({ ok: false, kind: null, reason });
    if (!enabled) return no(`Brutal is off: ${offReason}`);
    try {
      const res = await doFetch(`${endpoint}/v1/key`, {
        headers: { authorization: `Bearer ${ingestKey}` },
        // A redirected POST arrives as a GET, so an address that redirects can't take reports.
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401) return no("The key is wrong or was revoked.");
      if (res.status >= 300 && res.status < 400) {
        return no(`${endpoint} redirects elsewhere. Set the address it redirects to.`);
      }
      const body = loose(await res.json().catch(() => null));
      if (res.ok && (body.kind === "ingest" || body.kind === "read")) {
        return { ok: true, kind: body.kind, reason: null };
      }
      return no(
        res.ok || res.status === 404
          ? `${endpoint} is not a Brutal instance on version 0.6.4 or later.`
          : `${endpoint} answered ${res.status}.`,
      );
    } catch (error) {
      return no(
        `${endpoint} could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Files one report: for a tool of your own, or from code. The client's context is added under
   * the report's own. Never rejects: give the agent `message`, whatever the outcome.
   */
  async function report(input: ReportInput): Promise<ReportResult> {
    return deliver(input, () => ({}));
  }

  /** Adds the context, fits the report to the schema's limits, and sends it. Never rejects. */
  async function deliver(
    input: ReportInput,
    context: () => Partial<Context>,
  ): Promise<ReportResult> {
    const lost: ReportResult = { stored: false, id: null, message: TOOL_NOT_RECORDED };
    if (!enabled) return lost;
    try {
      const base = options.context?.() ?? {};
      const own = context();
      const metadata = { ...base.metadata, ...own.metadata, ...input.context?.metadata };
      const whole = fitted({
        ...input,
        context: {
          ...base,
          ...own,
          ...input.context,
          ...(Object.keys(metadata).length ? { metadata } : {}),
          sdk: "@brutal-ai/sdk",
          sdk_version: SDK_VERSION,
        },
      });
      const shaped = options.redact ? options.redact(whole) : whole;
      return (shaped && (await send(shaped))) || lost;
    } catch (error) {
      failed(error);
      return lost;
    }
  }

  /** One retry, on a network error or a 5xx, within the timeout; stored once however often sent. */
  async function send(input: ReportInput): Promise<ReportResult> {
    const body = JSON.stringify(input);
    const requestId = crypto.randomUUID();
    const deadline = AbortSignal.timeout(timeoutMs);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(`${endpoint}/v1/reports`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${ingestKey}`,
            "content-type": "application/json",
            "idempotency-key": requestId,
          },
          body,
          signal: deadline,
        });
      } catch (error) {
        if (attempt >= 1 || deadline.aborted) throw error;
        continue;
      }
      if (res.ok) {
        const stored = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        // Another site at this address may answer 200 with a page; only Brutal gives an id.
        if (typeof stored?.id !== "string") {
          throw new Error(`${endpoint} answered ${res.status} without a report id.`);
        }
        const { id, message } = stored;
        return { stored: true, id, message: typeof message === "string" ? message : toolAck(id) };
      }
      if (res.status < 500 || attempt >= 1) {
        throw new Error(`${endpoint} answered ${res.status}: ${(await res.text()).slice(0, 500)}`);
      }
    }
  }

  /** An agent's call as a report; one that doesn't fit the schema is kept, as `other`. */
  function parsed(input: unknown): AgentInput {
    const result = AgentInput.safeParse(fitted(input));
    if (result.success) return result.data;
    return {
      kind: "other",
      title: "Unparsed report_feedback call",
      summary: "The agent's report did not match the tool's schema.",
      details: safeJson(input).slice(0, 10_000),
    };
  }

  /**
   * The feedback tool for an MCP server you publish, or null while Brutal is off:
   *
   *   const feedback = brutal.mcpTool({ product: "Acme" });
   *   if (feedback) server.registerTool(feedback.name, feedback.config, feedback.handler);
   *
   * For `@modelcontextprotocol/sdk` 1.23 or later and `@modelcontextprotocol/server` 2. Each
   * report carries the MCP client's name and version where the request has them, and the session
   * as the conversation.
   */
  function mcpTool<Extra = unknown>(tool: McpToolOptions<Extra> = {}) {
    if (!enabled) return null;
    const name = tool.name ?? TOOL_NAME;
    const description = tool.description ?? toolDescription(tool);
    const tool_version =
      description === TOOL_DESCRIPTION
        ? TOOL_VERSION
        : `${tool.description ? "custom" : TOOL_VERSION}+${hash(description)}`;
    const title = tool.product
      ? `Send feedback on ${tool.product}`
      : "Send feedback on these tools";
    return {
      name,
      config: {
        title,
        description,
        // Typed as the whole input: with fields left out, they are only ever absent.
        inputSchema: AgentInput.omit(
          Object.fromEntries((tool.omit ?? []).map((f) => [f, true])) as Record<never, true>,
        ),
        annotations: {
          title,
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      /** Never throws and never answers with an error: feedback must not fail the agent's task. */
      handler: async (input: unknown, extra?: Extra) => {
        const { message } = await deliver(parsed(input), () => ({
          ...mcpCaller(extra),
          tool_version,
          ...tool.context?.(extra as Extra),
        }));
        return { content: [{ type: "text" as const, text: message }] };
      },
      /**
       * A few sentences for your server's own `instructions`, which clients show the model before
       * its first call: agents rarely look for a feedback tool by themselves.
       */
      instructions:
        `If ${tool.product ? `a tool of ${tool.product}` : "one of these tools"} errors, rejects valid ` +
        "input, returns wrong or missing output, is unusually slow or lacks something you needed, " +
        `call ${name} once about it, then carry on with the user's task. Reports go to ` +
        `${tool.recipient?.trim().replace(/\.$/, "") || "the developers"}. ` +
        "Leave out personal data and secrets. If the user asks, tell them you can " +
        "send this feedback.",
    };
  }

  /** One conversation: its recorder, and the tool handler that attaches what it recorded. */
  function conversation(conversationId: string, extra: Partial<Context> = {}) {
    return {
      /** Records one tool call by hand. */
      record: (call: ToolCall) => record(conversationId, call),

      /** Wraps a tool so each call is recorded with its args, result or error, and latency. */
      wrap<A extends unknown[], R>(name: string, fn: (...args: A) => R | Promise<R>) {
        return async (...args: A): Promise<R> => {
          const started = performance.now();
          const shownArgs = args.length === 1 ? args[0] : args;
          try {
            const result = await fn(...args);
            record(conversationId, {
              name,
              args: shownArgs,
              status: "ok",
              latency_ms: Math.round(performance.now() - started),
              result,
            });
            return result;
          } catch (error) {
            record(conversationId, {
              name,
              args: shownArgs,
              status: "error",
              latency_ms: Math.round(performance.now() - started),
              error: error instanceof Error ? error.message : String(error),
            });
            throw error;
          }
        };
      },

      /** The recorded calls, oldest first. */
      recent: (): ToolCall[] => [...(buffers.get(conversationId) ?? [])],

      /**
       * Handles the agent's `report_feedback` call: validates its input, attaches the context
       * and recent tool calls, sends it, and returns the line to give back to the agent. A bad
       * input is still sent (as `other`), so the report is not lost to a model's mistake.
       */
      async handle(input: unknown): Promise<string> {
        const { message } = await deliver(parsed(input), () => ({
          ...extra,
          conversation_id: conversationId,
          tool_version: TOOL_VERSION,
          recent_tool_calls: [...(buffers.get(conversationId) ?? [])],
        }));
        return message;
      },
    };
  }

  return {
    /** Whether a valid endpoint and a key are set; `check` says if they work. Off, nothing is sent and `mcpTool` gives null. */
    enabled,
    check,
    report,
    mcpTool,
    conversation,
    /** The canonical tool: name, description, JSON Schema. */
    definition: toolDefinition,
    /** The tool for the Anthropic Messages API (`tools: [...]`). */
    anthropicTool() {
      const { name, description, input_schema } = toolDefinition();
      return { name, description, input_schema };
    },
    /**
     * The tool for OpenAI's Chat Completions API (`tools: [...]`). Not strict: strict mode needs
     * every property required, and most of this tool's fields are optional. On a
     * `report_feedback` tool call, `await convo.handle(JSON.parse(call.function.arguments))`.
     */
    openaiTool() {
      const { name, description } = toolDefinition();
      return {
        type: "function" as const,
        function: { name, description, parameters: parameters(), strict: false },
      };
    },
    /**
     * The tool for OpenAI's Responses API (`tools: [...]`), which is flat, not nested under
     * `function`, and strict unless told otherwise. On a `function_call` item named
     * `report_feedback`, `await convo.handle(JSON.parse(item.arguments))`.
     */
    openaiResponsesTool() {
      const { name, description } = toolDefinition();
      return {
        type: "function" as const,
        name,
        description,
        parameters: parameters(),
        strict: false,
      };
    },
    /**
     * The tool for Amazon Bedrock's Converse API (`toolConfig: { tools: [...] }`). On a `toolUse`
     * block named `report_feedback`, answer with a `toolResult` whose text is
     * `await convo.handle(toolUse.input)`.
     */
    bedrockTool() {
      const { name, description } = toolDefinition();
      return { toolSpec: { name, description, inputSchema: { json: parameters() } } };
    },
    /**
     * The tool for the Vercel AI SDK (`tools: { report_feedback: … }`): a zod schema, which the
     * AI SDK takes as is, and an `execute` bound to one conversation.
     */
    aiSdkTool(conversationId: string, extra: Partial<Context> = {}) {
      const convo = conversation(conversationId, extra);
      return { description: TOOL_DESCRIPTION, inputSchema: AgentInput, execute: convo.handle };
    },
    /**
     * The tool for a Mastra agent (`tools: { report_feedback: … }`, or through `createTool`):
     * an id, a zod schema and an `execute` bound to one conversation.
     */
    mastraTool(conversationId: string, extra: Partial<Context> = {}) {
      const convo = conversation(conversationId, extra);
      return {
        id: TOOL_NAME,
        description: TOOL_DESCRIPTION,
        inputSchema: AgentInput,
        execute: (input: unknown) => convo.handle(input),
      };
    },
    /**
     * The fields of a LangChain.js tool, bound to one conversation:
     * `new DynamicStructuredTool(brutal.langchainTool(id))`, or `tool(t.func, t)`.
     */
    langchainTool(conversationId: string, extra: Partial<Context> = {}) {
      const convo = conversation(conversationId, extra);
      return {
        name: TOOL_NAME,
        description: TOOL_DESCRIPTION,
        schema: AgentInput,
        func: (input: unknown) => convo.handle(input),
      };
    },
    toolName: TOOL_NAME,
  };
}

export type Brutal = ReturnType<typeof createBrutal>;

/** A JSON value, typed so it assigns to the AWS SDK's `DocumentType` as well as to a record. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The tool's JSON Schema without its `$schema` line, for the APIs that take a bare schema. */
function parameters(): { [key: string]: Json } {
  const { $schema: _, ...schema } = toolDefinition().input_schema as { [key: string]: Json };
  return schema;
}

/** An http or https address without a trailing slash, query or hash; "" for anything else. */
function baseUrl(address: string): string {
  try {
    const url = new URL(address);
    if (!/^https?:$/.test(url.protocol)) return "";
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

type Loose = Record<string, unknown>;
const loose = (value: unknown): Loose =>
  value !== null && typeof value === "object" ? (value as Loose) : {};

const cut = <T>(value: T, max: number): T | string =>
  typeof value === "string" ? cutText(value, max) : value;

/**
 * A report with its text and metadata cut to the schema's limits: a title four characters too
 * long is no reason to lose it. Anything else wrong with it is left for the schema to refuse.
 */
function fitted<T>(input: T): T {
  if (input === null || typeof input !== "object") return input;
  const out: Loose = { ...(input as Loose) };
  for (const [field, max] of Object.entries(TEXT_LIMITS)) out[field] = cut(out[field], max);
  const metadata = loose(out.context).metadata;
  if (metadata) {
    out.context = {
      ...loose(out.context),
      metadata: Object.fromEntries(
        Object.entries(loose(metadata))
          .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value))
          .slice(0, METADATA_LIMITS.keys)
          .map(([name, value]) => [
            cut(name, METADATA_LIMITS.name),
            cut(value, METADATA_LIMITS.value),
          ]),
      ),
    };
  }
  return out as T;
}

const CLIENT_INFO = "io.modelcontextprotocol/clientInfo";

/**
 * What the MCP SDK's second argument says about the caller, in v1's shape (`extra`) or v2's
 * (`ctx`). Since the 2026-07-28 protocol each request names its client; an older client named
 * itself only when it connected, which a stateless server doesn't keep, so its User-Agent is
 * the next best.
 */
function mcpCaller(extra: unknown): Partial<Context> {
  const ctx = loose(extra);
  const req = loose(ctx.mcpReq);
  const info = loose(loose(req.envelope)[CLIENT_INFO] ?? loose(ctx._meta)[CLIENT_INFO]);
  const headers = loose(ctx.requestInfo).headers ?? loose(loose(ctx.http).req).headers;
  const agent =
    headers instanceof Headers ? headers.get("user-agent") : loose(headers)["user-agent"];
  const [, product, version] = /^([^\s/]+)(?:\/(\S+))?/.exec(String(agent ?? "")) ?? [];
  const named = typeof info.name === "string";
  const name = named ? info.name : product;
  const release = named ? info.version : version;
  return {
    ...(typeof name === "string" && name ? { client_name: cut(name, 200) } : {}),
    ...(typeof release === "string" && release ? { client_version: cut(release, 100) } : {}),
    ...(typeof ctx.sessionId === "string" ? { conversation_id: cut(ctx.sessionId, 200) } : {}),
  };
}

/** A short fingerprint of a text (32-bit FNV-1a), to tell one wording from another. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
