import { expect, test } from "bun:test";
import { createBrutal } from "@brutal-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { harness } from "./harness";

/** Someone else's server filing reports: over plain HTTP and with the SDK, against the Worker. */

async function project() {
  const h = harness();
  const cookie = await h.signIn("owner@example.com");
  const made = await h.call("/api/projects", { method: "POST", body: { name: "Acme" }, cookie });
  const { id } = (await made.json()) as { id: string };
  const key = async (kind: string) => {
    const res = await h.call(`/api/projects/${id}/keys`, {
      method: "POST",
      body: { kind, name: kind },
      cookie,
    });
    return ((await res.json()) as { secret: string }).secret;
  };
  const ingest = await key("ingest");
  const read = await key("read");
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    h.keyed(ingest, "/v1/reports", { method: "POST", body: JSON.stringify(body), headers });
  const list = async () =>
    ((await (await h.keyed(read, "/v1/reports")).json()) as { reports: Record<string, unknown>[] })
      .reports;
  return { h, ingest, read, post, list };
}

const REPORT = { kind: "bug", title: "t", summary: "s" };

test("HTTP: the answer has the agent's line, names what it ignored, and a repeat is stored once", async () => {
  const p = await project();
  const body = {
    ...REPORT,
    tool_input: '{"year":"2024-25"}',
    tool_output: "error: bad year",
    severity: "high",
    context: { client_name: "claude-code", region: "eu", metadata: { region: "eu" } },
  };
  const first = await p.post(body, { "Idempotency-Key": "abc" });
  expect(first.status).toBe(201);
  const answer = (await first.json()) as { id: string };
  expect(answer).toEqual({
    id: answer.id,
    message: `Feedback recorded (${answer.id}). Carry on with the user's task.`,
    ignored: ["severity", "context.region"],
  } as never);
  expect(await (await p.post(body, { "Idempotency-Key": "abc" })).json()).toEqual(answer);
  const reports = await p.list();
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    tool_input: '{"year":"2024-25"}',
    tool_output: "error: bad year",
    context: { client_name: "claude-code", metadata: { region: "eu" } },
  });
  // Text over a limit is cut, over HTTP and on the feedback server, not refused.
  const long = { kind: "bug", title: "x".repeat(150), summary: "y".repeat(700) };
  expect((await p.post(long)).status).toBe(201);
  const agent = new Client({ name: "test", version: "0" });
  await agent.connect(
    new StreamableHTTPClientTransport(new URL("https://brutal.test/feedback/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${p.ingest}` } },
      fetch: async (url, init) => p.h.app.request(new Request(url, init), undefined, p.h.bindings),
    }),
  );
  const filed = await agent.callTool({ name: "report_feedback", arguments: long });
  expect(filed.isError).toBeFalsy();
  for (const report of (await p.list()).slice(0, 2)) {
    expect(report.title).toBe(`${"x".repeat(99)}…`);
    expect(report.summary).toHaveLength(500);
  }
  expect((await p.post(body, { "Idempotency-Key": "x".repeat(201) })).status).toBe(400);
  const bad = await p.post({ kind: "nope" });
  expect(await bad.json()).toMatchObject({ message: expect.stringContaining("do not retry") });
});

test("the SDK's report arrives, a lost answer is not stored twice, and a user's can be deleted", async () => {
  const p = await project();
  let lose = true;
  const brutal = createBrutal({
    endpoint: "https://brutal.test",
    ingestKey: p.ingest,
    context: () => ({ app_version: "1.4.0", metadata: { region: "eu" } }),
    fetch: (async (url: string, init: RequestInit) => {
      const res = await p.h.app.request(new Request(url, init), undefined, p.h.bindings);
      if (lose) {
        lose = false;
        throw new TypeError("connection reset"); // stored, but the answer never came
      }
      return res;
    }) as typeof fetch,
  });
  const { stored, id } = await brutal.report({
    kind: "friction",
    title: "t",
    summary: "s",
    context: { user_id: "u1" },
  });
  expect(stored).toBe(true);
  const reports = await p.list();
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    id,
    context: { user_id: "u1", app_version: "1.4.0", metadata: { region: "eu" } },
  });
  const drop = (query: string) => p.h.keyed(p.read, `/v1/reports${query}`, { method: "DELETE" });
  expect((await drop("?user_id=u1&conversation_id=c")).status).toBe(400);
  expect(await (await drop("?user_id=u1")).json()).toEqual({ deleted: 1 });

  await brutal.report({ kind: "bug", title: "t", summary: "s", context: { user_id: "u2" } });
  const review = new Client({ name: "test", version: "0" });
  await review.connect(
    new StreamableHTTPClientTransport(new URL("https://brutal.test/review/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${p.read}` } },
      fetch: async (url, init) => p.h.app.request(new Request(url, init), undefined, p.h.bindings),
    }),
  );
  await review.callTool({ name: "delete_report", arguments: { user_id: "u2" } });
  expect(await p.list()).toEqual([]);
});

test("check() against the instance: a working key, its kind, and a wrong one; nothing is filed", async () => {
  const p = await project();
  const check = (ingestKey: string) =>
    createBrutal({
      endpoint: "https://brutal.test",
      ingestKey,
      fetch: (async (url: string, init: RequestInit) =>
        p.h.app.request(new Request(url, init), undefined, p.h.bindings)) as typeof fetch,
    }).check();
  expect(await check(p.ingest)).toEqual({ ok: true, kind: "ingest", reason: null });
  expect(await check(p.read)).toEqual({ ok: true, kind: "read", reason: null });
  expect(await check("wrong")).toMatchObject({ ok: false, reason: expect.stringContaining("key") });
  expect(await p.list()).toEqual([]);
});

test("the OpenAPI document covers every /v1 route and its references resolve", async () => {
  const { h } = await project();
  const res = await h.app.request("https://brutal.test/v1/openapi.json");
  expect(res.status).toBe(200);
  const doc = (await res.json()) as {
    paths: Record<string, Record<string, unknown>>;
    components: { schemas: Record<string, { properties: object }> };
  };
  const described = Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((m) => `${m} ${path.replace("{id}", ":id")}`),
  );
  const source = await Bun.file(`${import.meta.dir}/../src/app.ts`).text();
  const routes = [...source.matchAll(/app\.(get|post|patch|delete)\("(\/v1\/[^"]+)"/g)].map(
    ([, method, path]) => `${method} ${path}`,
  );
  expect(described.sort()).toEqual([...new Set(routes)].sort());
  for (const [, name] of JSON.stringify(doc).matchAll(/#\/components\/schemas\/(\w+)/g)) {
    expect(doc.components.schemas).toHaveProperty(name as string);
  }
  expect(doc.components.schemas.ReportInput?.properties).toHaveProperty("tool_input");
});
