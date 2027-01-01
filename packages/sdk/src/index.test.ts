import { expect, test } from "bun:test";
import {
  AgentInput,
  TOOL_DESCRIPTION,
  TOOL_NAME,
  TOOL_NOT_RECORDED,
  toolDefinition,
} from "@brutal-ai/schema";
import { createBrutal, type Json } from "./index";

/** A fake server: records what was posted, answers with the given statuses in turn. */
function fakeServer(statuses: (number | "network")[] = [201]) {
  const posted: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  let i = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    const status = statuses[Math.min(i++, statuses.length - 1)];
    if (status === "network") throw new TypeError("fetch failed");
    posted.push({
      url,
      auth: new Headers(init.headers).get("authorization"),
      body: JSON.parse(String(init.body)),
    });
    return new Response(status < 300 ? '{"id":"rep_1"}' : "nope", { status });
  }) as typeof globalThis.fetch;
  return { fetch, posted };
}

const opts = (fetch: typeof globalThis.fetch) => ({
  endpoint: "https://brutal.test/",
  ingestKey: "brutal_ingest_x",
  fetch,
  context: () => ({ app_version: "1.4.0", environment: "test" }),
});

const quiet = (fetch: typeof globalThis.fetch) => ({ ...opts(fetch), onError: () => {} });

test("a report carries the recent tool calls without the agent naming them", async () => {
  const server = fakeServer();
  const brutal = createBrutal(opts(server.fetch));
  const convo = brutal.conversation("conv_1", { agent_name: "otto" });
  const search = convo.wrap("search_parts", async (q: { year: string }) => {
    if (q.year.includes("-")) throw new Error("year must be YYYY");
    return [];
  });
  await search({ year: "2024" });
  await expect(search({ year: "2024-25" })).rejects.toThrow("year must be YYYY");

  const ack = await convo.handle({
    kind: "friction",
    title: "Year filter rejects fiscal years",
    summary: "search_parts refused 2024-25.",
    tool_name: "search_parts",
  });
  expect(ack).toBe("Feedback recorded (rep_1). Carry on with the user's task.");
  expect(server.posted).toHaveLength(1);
  const { url, auth, body } = server.posted[0];
  expect(url).toBe("https://brutal.test/v1/reports");
  expect(auth).toBe("Bearer brutal_ingest_x");
  const context = body.context as Record<string, unknown> & {
    recent_tool_calls: { name: string; status: string; error?: string }[];
  };
  expect(context).toMatchObject({
    conversation_id: "conv_1",
    agent_name: "otto",
    app_version: "1.4.0",
    sdk: "@brutal-ai/sdk",
  });
  expect(context.recent_tool_calls.map((c) => c.status)).toEqual(["ok", "error"]);
  expect(context.recent_tool_calls[1].error).toBe("year must be YYYY");
});

test("buffers are per conversation, capped, and clip large fields", async () => {
  const brutal = createBrutal({
    ...opts(fakeServer().fetch),
    maxRecentCalls: 3,
    maxFieldChars: 10,
  });
  const a = brutal.conversation("a");
  for (let i = 0; i < 5; i++) a.record({ name: `t${i}`, result: "x".repeat(50) });
  expect(a.recent().map((c) => c.name)).toEqual(["t2", "t3", "t4"]);
  expect(String(a.recent()[0].result)).toStartWith("xxxxxxxxxx…");
  expect(brutal.conversation("b").recent()).toEqual([]);
});

test("delivery never throws: network errors retry once, then give up quietly", async () => {
  const errors: unknown[] = [];
  const flaky = fakeServer(["network", 201]);
  const brutal = createBrutal({ ...opts(flaky.fetch), onError: (e) => errors.push(e) });
  expect(await brutal.report({ kind: "bug", title: "t", summary: "s" })).toEqual({
    stored: true,
    id: "rep_1",
    message: "Feedback recorded (rep_1). Carry on with the user's task.",
  });

  const down = fakeServer(["network"]);
  const dead = createBrutal({ ...opts(down.fetch), onError: (e) => errors.push(e) });
  expect(await dead.conversation("c").handle({ kind: "bug", title: "t", summary: "s" })).toBe(
    TOOL_NOT_RECORDED,
  );
  expect(errors).toHaveLength(1);
});

test("a 4xx is not retried; a 5xx is, once", async () => {
  const bad = fakeServer([400, 201]);
  expect(
    (await createBrutal(quiet(bad.fetch)).report({ kind: "bug", title: "t", summary: "s" })).stored,
  ).toBe(false);
  expect(bad.posted).toHaveLength(1);
  const busy = fakeServer([503, 201]);
  expect(
    (await createBrutal(quiet(busy.fetch)).report({ kind: "bug", title: "t", summary: "s" }))
      .stored,
  ).toBe(true);
  expect(busy.posted).toHaveLength(2);
});

test("redact can scrub or drop; a malformed call is still sent as other", async () => {
  const server = fakeServer();
  const brutal = createBrutal({
    ...opts(server.fetch),
    redact: (r) => (r.title.includes("drop") ? null : { ...r, summary: "[redacted]" }),
  });
  const convo = brutal.conversation("c");
  await convo.handle({ kind: "bug", title: "drop me", summary: "secret" });
  await convo.handle({ kind: "bug", title: "keep", summary: "secret" });
  await convo.handle({ nonsense: true });
  expect(server.posted.map((p) => [p.body.kind, p.body.summary])).toEqual([
    ["bug", "[redacted]"],
    ["other", "[redacted]"],
  ]);
});

test("anthropic and AI SDK formats", () => {
  const brutal = createBrutal(opts(fakeServer().fetch));
  const anthropic = brutal.anthropicTool();
  expect(anthropic.name).toBe("report_feedback");
  expect(Object.keys(anthropic)).toEqual(["name", "description", "input_schema"]);
  const ai = brutal.aiSdkTool("c");
  expect(Object.keys(ai)).toEqual(["description", "inputSchema", "execute"]);
  expect(ai.description).toBe(TOOL_DESCRIPTION);
  expect(ai.inputSchema).toBe(AgentInput);
});

test("OpenAI formats: a function tool, nested for Chat Completions, flat for Responses", () => {
  const brutal = createBrutal(opts(fakeServer().fetch));
  const { input_schema } = toolDefinition();
  const { $schema, ...bare } = input_schema as { [key: string]: Json };
  expect($schema).toBeString();

  const chat = brutal.openaiTool();
  expect(Object.keys(chat)).toEqual(["type", "function"]);
  expect(chat.type).toBe("function");
  expect(chat.function).toEqual({
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: bare,
    strict: false,
  });

  const responses = brutal.openaiResponsesTool();
  expect(responses).toEqual({
    type: "function",
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: bare,
    strict: false,
  });
  // Strict mode would need every property required; this schema has optional ones, so it is off.
  const params = responses.parameters as { properties: object; required: string[] };
  expect(params.required.length).toBeLessThan(Object.keys(params.properties).length);
});

test("Bedrock Converse format: toolSpec with the schema under inputSchema.json", () => {
  const brutal = createBrutal(opts(fakeServer().fetch));
  const tool = brutal.bedrockTool();
  expect(Object.keys(tool)).toEqual(["toolSpec"]);
  expect(Object.keys(tool.toolSpec)).toEqual(["name", "description", "inputSchema"]);
  expect(tool.toolSpec.name).toBe(TOOL_NAME);
  expect(tool.toolSpec.description).toBe(TOOL_DESCRIPTION);
  expect(Object.keys(tool.toolSpec.inputSchema)).toEqual(["json"]);
  expect(tool.toolSpec.inputSchema.json).toMatchObject({
    type: "object",
    required: ["kind", "title", "summary"],
    additionalProperties: false,
  });
  expect(tool.toolSpec.inputSchema.json).not.toHaveProperty("$schema");
});

test("Mastra and LangChain formats: zod schema, canonical name and description", () => {
  const brutal = createBrutal(opts(fakeServer().fetch));
  const mastra = brutal.mastraTool("c");
  expect(Object.keys(mastra)).toEqual(["id", "description", "inputSchema", "execute"]);
  expect(mastra.id).toBe(TOOL_NAME);
  expect(mastra.description).toBe(TOOL_DESCRIPTION);
  expect(mastra.inputSchema).toBe(AgentInput);
  const langchain = brutal.langchainTool("c");
  expect(Object.keys(langchain)).toEqual(["name", "description", "schema", "func"]);
  expect(langchain.name).toBe(TOOL_NAME);
  expect(langchain.description).toBe(TOOL_DESCRIPTION);
  expect(langchain.schema).toBe(AgentInput);
});

test("every format's call reaches handle and the report carries the conversation", async () => {
  const server = fakeServer();
  const brutal = createBrutal(opts(server.fetch));
  const input = { kind: "bug", title: "t", summary: "s", tool_name: "search_parts" };
  const ack = "Feedback recorded (rep_1). Carry on with the user's task.";

  // OpenAI (both APIs) hands over the arguments as a JSON string.
  const openaiCall = { function: { name: TOOL_NAME, arguments: JSON.stringify(input) } };
  expect(openaiCall.function.name).toBe(brutal.openaiTool().function.name);
  expect(
    await brutal.conversation("openai").handle(JSON.parse(openaiCall.function.arguments)),
  ).toBe(ack);

  // Bedrock Converse: a toolUse block, answered with a toolResult.
  const toolUse = { toolUseId: "tooluse_1", name: TOOL_NAME, input };
  expect(toolUse.name).toBe(brutal.bedrockTool().toolSpec.name);
  const toolResult = {
    toolUseId: toolUse.toolUseId,
    content: [{ text: await brutal.conversation("bedrock").handle(toolUse.input) }],
  };
  expect(toolResult.content[0].text).toBe(ack);

  // The zod formats call execute/func with the parsed input (and options after it).
  expect(await brutal.aiSdkTool("ai").execute(input)).toBe(ack);
  expect(await brutal.mastraTool("mastra").execute(input)).toBe(ack);
  expect(await brutal.langchainTool("langchain").func(input)).toBe(ack);

  expect(
    server.posted.map((p) => (p.body.context as { conversation_id: string }).conversation_id),
  ).toEqual(["openai", "bedrock", "ai", "mastra", "langchain"]);
  for (const p of server.posted) expect(p.body).toMatchObject(input);
});

test("a retry carries the same Idempotency-Key, and another report its own", async () => {
  const keys: (string | null)[] = [];
  let status = 503;
  const brutal = createBrutal(
    opts((async (_url: string, init: RequestInit) => {
      keys.push(new Headers(init.headers).get("idempotency-key"));
      const res = new Response('{"id":"rep_1","message":"Thanks."}', { status });
      status = 201;
      return res;
    }) as typeof globalThis.fetch),
  );
  const result = await brutal.report({ kind: "bug", title: "t", summary: "s" });
  expect(result).toEqual({ stored: true, id: "rep_1", message: "Thanks." }); // the server's line
  await brutal.report({ kind: "bug", title: "t", summary: "s" });
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

test("report() adds the client's context under its own, merges metadata, and fits the limits", async () => {
  const server = fakeServer();
  const brutal = createBrutal({
    ...opts(server.fetch),
    context: () => ({
      app_version: "1",
      environment: "test",
      metadata: { region: "eu", plan: "a" },
    }),
  });
  await brutal.report({
    kind: "bug",
    title: "x".repeat(150),
    summary: "s",
    context: {
      user_id: "u1",
      environment: "prod",
      metadata: { plan: "b", long: "y".repeat(2000), bad: null as never },
    },
  });
  const { title, context } = server.posted[0].body as {
    title: string;
    context: { metadata: Record<string, string> };
  };
  expect(title).toHaveLength(100);
  expect(context).toMatchObject({ app_version: "1", environment: "prod", user_id: "u1" });
  expect(Object.keys(context.metadata)).toEqual(["region", "plan", "long"]);
  expect(context.metadata.plan).toBe("b");
  expect(context.metadata.long).toHaveLength(1000);
});

test("without an address and a key it is off: no tool, nothing sent, no noise", async () => {
  const server = fakeServer();
  const errors: unknown[] = [];
  const onError = (e: unknown) => errors.push(e);
  for (const off of [{}, { endpoint: "", ingestKey: " " }]) {
    const brutal = createBrutal({ ...off, fetch: server.fetch, onError });
    expect(brutal.enabled).toBe(false);
    expect(brutal.mcpTool({ product: "Acme" })).toBeNull();
    expect(await brutal.report({ kind: "bug", title: "t", summary: "s" })).toEqual({
      stored: false,
      id: null,
      message: TOOL_NOT_RECORDED,
    });
  }
  expect(errors).toEqual([]);
  // Half set is a mistake: still off, but said once.
  expect(createBrutal({ endpoint: "https://b.test", onError }).enabled).toBe(false);
  expect(String(errors[0])).toContain("ingestKey is not set");
  expect(server.posted).toEqual([]);
});

test("a failing context, redact or onError never reaches the agent", async () => {
  const boom = () => {
    throw new Error("boom");
  };
  const { fetch } = fakeServer();
  const input = { kind: "bug", title: "t", summary: "s" } as const;
  for (const bad of [{ context: boom }, { redact: boom }]) {
    const brutal = createBrutal({ ...opts(fetch), ...bad, onError: boom });
    expect((await brutal.report(input)).stored).toBe(false);
    expect(await brutal.conversation("c").handle(input)).toBe(TOOL_NOT_RECORDED);
  }
});

test("an address that answers 200 with a page is not Brutal: nothing is claimed", async () => {
  const errors: unknown[] = [];
  const brutal = createBrutal({
    ...opts((async () => new Response("<html>")) as unknown as typeof globalThis.fetch),
    onError: (e) => errors.push(e),
  });
  expect((await brutal.report({ kind: "bug", title: "t", summary: "s" })).stored).toBe(false);
  expect(errors).toHaveLength(1);
});

test("an address that is not an http(s) URL turns it off, and says so without repeating it", async () => {
  for (const endpoint of ["acme.test", "localhost:8787", "ftp://b.test", "https://"]) {
    const errors: unknown[] = [];
    const server = fakeServer();
    const brutal = createBrutal({
      ...opts(server.fetch),
      endpoint,
      onError: (e) => errors.push(e),
    });
    expect(brutal.enabled).toBe(false);
    expect(brutal.mcpTool()).toBeNull();
    expect(String(errors[0])).toContain("endpoint is not an http or https URL");
    expect(String(errors[0])).not.toContain("acme.test");
    expect(await brutal.check()).toMatchObject({ ok: false, kind: null });
    expect(server.posted).toHaveLength(0);
  }
  // Copied from the browser's address bar.
  const server = fakeServer();
  const brutal = createBrutal({ ...opts(server.fetch), endpoint: "https://b.test/#settings/keys" });
  await brutal.report({ kind: "bug", title: "t", summary: "s" });
  expect(server.posted[0].url).toBe("https://b.test/v1/reports");
});

test("check() tells a working key from what can be wrong, files nothing and never rejects", async () => {
  const errors: unknown[] = [];
  const check = (answer: () => Response | Promise<Response>) =>
    createBrutal({
      ...opts((async (url: string, init: RequestInit) => {
        expect(url).toBe("https://brutal.test/v1/key");
        expect(init.method ?? "GET").toBe("GET");
        return answer();
      }) as typeof globalThis.fetch),
      onError: (e) => errors.push(e),
    }).check();
  expect(await check(() => Response.json({ kind: "ingest" }))).toEqual({
    ok: true,
    kind: "ingest",
    reason: null,
  });
  const reason = async (answer: () => Response | Promise<Response>) => {
    const result = await check(answer);
    expect(result.ok).toBe(false);
    expect(result.reason).not.toContain("brutal_ingest_x");
    return result.reason;
  };
  expect(await reason(() => new Response("{}", { status: 401 }))).toContain("key is wrong");
  expect(await reason(() => new Response("404", { status: 404 }))).toContain("0.6.4 or later");
  expect(await reason(() => new Response("<html>"))).toContain("not a Brutal instance");
  expect(await reason(() => new Response(null, { status: 301 }))).toContain("redirects");
  expect(await reason(() => new Response("", { status: 503 }))).toContain("answered 503");
  expect(await reason(() => Promise.reject(new TypeError("no such host")))).toContain(
    "could not be reached: no such host",
  );
  expect(errors).toHaveLength(0);
});
