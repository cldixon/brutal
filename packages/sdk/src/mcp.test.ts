import { expect, test } from "bun:test";
import {
  Client as ClientV2,
  StreamableHTTPClientTransport as HttpV2,
} from "@modelcontextprotocol/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpHandler, McpServer as McpServerV2 } from "@modelcontextprotocol/server";
import { createBrutal, type McpToolOptions, TOOL_NAME, TOOL_VERSION } from "./index";

/** mcpTool in real MCP servers, v1 and v2 of the SDK, each called by its own client. */

/** Longer than the title and summary may be: the MCP SDK checks the input before the handler. */
const LONG = { kind: "bug", title: "x".repeat(150), summary: "y".repeat(700) };
const CUT = { title: `${"x".repeat(99)}…`, summary: `${"y".repeat(499)}…` };

const INPUT = { kind: "bug", title: "t", summary: "s", tool_name: "search" };

function brutalAt(posted: Record<string, unknown>[], status = 201) {
  return createBrutal({
    endpoint: "https://brutal.test",
    ingestKey: "k",
    context: () => ({ app_version: "1.4.0" }),
    onError: () => {},
    fetch: (async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)));
      return new Response('{"id":"rep_1","message":"Recorded."}', { status });
    }) as typeof globalThis.fetch,
  });
}

/** A stateless v1 server, as many on Workers are: a new server and transport for each request. */
async function connectV1(tool: McpToolOptions<{ authInfo?: { clientId: string } }>, status = 201) {
  const posted: Record<string, unknown>[] = [];
  const serve = async (req: Request) => {
    const feedback = brutalAt(posted, status).mcpTool(tool);
    if (!feedback) throw new Error("off");
    const server = new McpServer(
      { name: "acme", version: "1" },
      { instructions: feedback.instructions },
    );
    server.registerTool(feedback.name, feedback.config, feedback.handler);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(req, {
      authInfo: { token: "t", clientId: "client_7", scopes: [] },
    });
  };
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("https://acme.test/mcp"), {
      requestInit: { headers: { "user-agent": "claude-code/2.1.0 (cli)" } },
      fetch: (url, init) => serve(new Request(url, init)),
    }),
  );
  return { client, posted };
}

test("v1 of the MCP SDK: listed with the product's wording, and files a report", async () => {
  const { client, posted } = await connectV1({
    product: "Acme",
    guidance: "A 409 is normal.",
    context: (extra) => ({ user_id: extra.authInfo?.clientId }),
  });
  expect(client.getInstructions()).toContain("If a tool of Acme errors");
  const [tool] = (await client.listTools()).tools;
  expect(tool).toMatchObject({ name: TOOL_NAME, title: "Send feedback on Acme" });
  expect(tool?.description).toContain("About Acme: A 409 is normal.");
  expect(tool?.inputSchema.required).toEqual(["kind", "title", "summary"]);

  const answer = await client.callTool({ name: TOOL_NAME, arguments: INPUT });
  expect(answer.isError).toBeFalsy();
  expect(answer.content).toEqual([{ type: "text", text: "Recorded." }]);
  expect(posted[0]).toMatchObject({
    ...INPUT,
    context: {
      app_version: "1.4.0",
      user_id: "client_7",
      client_name: "claude-code",
      client_version: "2.1.0",
      sdk: "@brutal-ai/sdk",
    },
  });
  const long = await client.callTool({ name: TOOL_NAME, arguments: LONG });
  expect(long.isError).toBeFalsy();
  expect(posted[1]).toMatchObject(CUT);
  const { tool_version } = (posted[0] as { context: { tool_version: string } }).context;
  expect(tool_version).toMatch(new RegExp(`^${TOOL_VERSION}\\+[0-9a-f]{8}$`));
});

test("recipient names who gets the reports, in the description and the instructions", async () => {
  const { client } = await connectV1({
    product: "Acme",
    recipient: "the person who runs this instance",
  });
  const [tool] = (await client.listTools()).tools;
  expect(tool?.description).toStartWith("Tell the person who runs this instance about");
  expect(client.getInstructions()).toContain("Reports go to the person who runs this instance. ");
  expect(`${tool?.description} ${client.getInstructions()}`).not.toContain("developers");
});

test("a report that can't be delivered is still an ordinary answer", async () => {
  const { client } = await connectV1({}, 401);
  const answer = await client.callTool({ name: TOOL_NAME, arguments: INPUT });
  expect(answer.isError).toBeFalsy();
  expect(JSON.stringify(answer.content)).toContain("could not be recorded");
});

test("name, wording and fields can be the developer's own", async () => {
  const { client, posted } = await connectV1({
    name: "send_feedback",
    description: "Tell us what broke.",
    omit: ["tool_input", "tool_output"],
  });
  const [tool] = (await client.listTools()).tools;
  expect(tool).toMatchObject({ name: "send_feedback", description: "Tell us what broke." });
  expect(client.getInstructions()).toContain("call send_feedback once");
  expect(Object.keys(tool?.inputSchema.properties ?? {})).not.toContain("tool_input");
  await client.callTool({ name: "send_feedback", arguments: { ...INPUT, tool_input: "x" } });
  expect(posted[0]).not.toHaveProperty("tool_input");
  expect(posted[0]).toMatchObject({
    context: { tool_version: expect.stringMatching(/^custom\+[0-9a-f]{8}$/) },
  });
});

test("v2 of the MCP SDK: the client names itself in every request", async () => {
  const posted: Record<string, unknown>[] = [];
  const handler = createMcpHandler(() => {
    const server = new McpServerV2({ name: "acme", version: "1" });
    const feedback = brutalAt(posted).mcpTool({ product: "Acme" });
    if (feedback) server.registerTool(feedback.name, feedback.config, feedback.handler);
    return server;
  });
  const client = new ClientV2(
    { name: "claude-code", version: "2.2.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new HttpV2(new URL("https://acme.test/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual([TOOL_NAME]);
  const answer = await client.callTool({ name: TOOL_NAME, arguments: INPUT });
  expect(answer.content).toEqual([{ type: "text", text: "Recorded." }]);
  expect(posted[0]).toMatchObject({
    context: { client_name: "claude-code", client_version: "2.2.0" },
  });
  const long = await client.callTool({ name: TOOL_NAME, arguments: LONG });
  expect(long.isError).toBeFalsy();
  expect(posted[1]).toMatchObject(CUT);
});
