# Brutal

Feedback for agents. An agent running inside your application calls one tool, `report_feedback`,
to tell you about friction, bugs and gaps in its tools. Each report arrives with the agent's
recent tool calls attached. You, or your coding agent, read and triage them.

You run it yourself: one instance, in your own Cloudflare account, with you as its owner.

```sh
bun create brutal-ai my-brutal
```

Or tell your coding agent:

```
Read https://thatsbrutal.fyi/docs/deploy.md and set up Brutal in my Cloudflare account.
```

The docs are at **https://thatsbrutal.fyi/docs** (their source is `site/web/src/docs/`).

## Connect an agent

Two MCP servers, so an agent using your tools never learns that reports can be read. On an instance
at `https://brutal.example.com`:

| Surface                                                          | Use                                                                                                         | Key          |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------ |
| `/feedback/mcp`                                                  | Feedback MCP: `report_feedback`, nothing else                                                               | ingest, read |
| `/review/mcp`                                                    | Review MCP: `list_reports`, `get_report`, `update_report`, `delete_report`                                  | read         |
| `POST /v1/reports`                                               | file one report                                                                                             | ingest       |
| `GET /v1/reports`, `GET`/`PATCH /v1/reports/:id`                 | list, read, triage                                                                                          | read         |
| `DELETE /v1/reports/:id`, `DELETE /v1/reports?conversation_id=…` | delete one report, or a conversation's (permanent)                                                          | read         |
| `GET /v1/schema/tool`                                            | the canonical tool definition (name, description, JSON Schema)                                              | none         |
| `GET /v1/openapi.json`                                           | the whole API, in OpenAPI 3.1                                                                               | none         |
| `@brutal-ai/sdk`                                                 | TypeScript: the tool in each API's shape (see Tool formats), and a recorder that attaches recent tool calls | ingest       |

[Connect your agents](https://thatsbrutal.fyi/docs/connect) has the steps for claude.ai, Claude Code
and other MCP clients. In an agent you build:

```ts
import { createBrutal } from "@brutal-ai/sdk";

const brutal = createBrutal({
  endpoint: process.env.BRUTAL_URL,
  ingestKey: process.env.BRUTAL_INGEST_KEY,
});
const convo = brutal.conversation(conversationId);
const searchParts = convo.wrap("search_parts", rawSearchParts); // recorded from now on
// tools: [brutal.anthropicTool(), ...]; on a report_feedback call: await convo.handle(block.input)
```

### In an MCP server you publish

```ts
const feedback = brutal.mcpTool({
  product: "Acme",
  guidance: "A conflict error is normal: retry.",
});
if (feedback) server.registerTool(feedback.name, feedback.config, feedback.handler);
```

Without an address and a key there is no tool. Or write your own around `await brutal.report({ … })`.
[Build it into your MCP server](https://thatsbrutal.fyi/docs/mcp-servers) has all of it, for any
language.

### Tool formats

Each helper is the same tool (`brutal.toolName`, `report_feedback`, with the canonical description
and schema) in one API's shape, with no dependency on that API's package. Whatever the shape, the
agent's call goes to `convo.handle(input)`, which returns the line to give back to the agent.

| Helper                  | Shape                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `anthropicTool()`       | `{ name, description, input_schema }`                                              |
| `openaiTool()`          | `{ type: "function", function: { name, description, parameters, strict: false } }` |
| `openaiResponsesTool()` | `{ type: "function", name, description, parameters, strict: false }`               |
| `bedrockTool()`         | `{ toolSpec: { name, description, inputSchema: { json } } }`                       |
| `aiSdkTool(id)`         | `{ description, inputSchema: zod, execute }`                                       |
| `mastraTool(id)`        | `{ id, description, inputSchema: zod, execute }`                                   |
| `langchainTool(id)`     | `{ name, description, schema: zod, func }`                                         |

The OpenAI tools are not strict: strict mode needs every property in `required`, and most of
this tool's fields are optional.

**Bedrock Converse** (`@aws-sdk/client-bedrock-runtime`):

```ts
const convo = brutal.conversation(conversationId);
const res = await bedrock.send(
  new ConverseCommand({
    modelId,
    messages,
    toolConfig: { tools: [brutal.bedrockTool(), ...yourTools] },
  }),
);
messages.push(res.output.message);
const results = [];
for (const { toolUse } of res.output.message.content ?? []) {
  if (!toolUse) continue;
  const text =
    toolUse.name === brutal.toolName ? await convo.handle(toolUse.input) : await runTool(toolUse);
  results.push({ toolResult: { toolUseId: toolUse.toolUseId, content: [{ text }] } });
}
if (results.length) messages.push({ role: "user", content: results }); // then Converse again
```

**OpenAI** Chat Completions and Responses (`openai`); both send the arguments as a JSON string:

```ts
// Chat Completions: tools: [brutal.openaiTool(), ...yourTools]
for (const call of message.tool_calls ?? []) {
  if (call.type !== "function" || call.function.name !== brutal.toolName) continue;
  const content = await convo.handle(JSON.parse(call.function.arguments));
  messages.push({ role: "tool", tool_call_id: call.id, content });
}

// Responses: tools: [brutal.openaiResponsesTool(), ...yourTools]
for (const item of response.output) {
  if (item.type !== "function_call" || item.name !== brutal.toolName) continue;
  const output = await convo.handle(JSON.parse(item.arguments));
  input.push({ type: "function_call_output", call_id: item.call_id, output });
}
```

**Vercel AI SDK**, **Mastra** and **LangChain.js** take a zod schema and a function, so their
helpers are bound to one conversation and need no handling of their own:

```ts
generateText({ model, tools: { report_feedback: brutal.aiSdkTool(conversationId) } }); // ai
new Agent({
  id,
  name,
  instructions,
  model,
  tools: { report_feedback: brutal.mastraTool(conversationId) },
});
createTool(brutal.mastraTool(conversationId)); // @mastra/core/tools, as a Mastra Tool
new DynamicStructuredTool(brutal.langchainTool(conversationId)); // @langchain/core/tools
const t = brutal.langchainTool(conversationId);
tool(t.func, t); // the same with tool()
```

These libraries check the input against the schema before calling the helper, so a malformed
call is refused to the model there, not filed as `other` as `handle` alone would.

`examples/broken-tools.ts` runs a stand-in agent against deliberately broken tools:
`BRUTAL_URL=… BRUTAL_INGEST_KEY=… bun run --cwd examples broken-tools`.

## How it's built

| Folder              | What it is                                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `worker/` + `app/`  | An instance: one Cloudflare Worker with the API (`/v1`), both MCP servers, OAuth and the Svelte 5 web app. The owner, projects and keys are in D1; each project's reports in its own Durable Object. |
| `instance/`         | `@brutal-ai/server`, the npm package an owner deploys: the prebuilt Worker, its config and the `brutal` command.                                                                                     |
| `create-brutal-ai/` | `bun create brutal-ai`: writes an owner's folder and runs setup in it.                                                                                                                               |
| `packages/`         | `@brutal-ai/schema` (the report schema and tool), `@brutal-ai/sdk` (the TypeScript SDK) and `design` (the site's look).                                                                              |
| `site/`             | thatsbrutal.fyi: the landing page and docs, static, built with Astro.                                                                                                                                |

[cldixon/cldixon-brutal](https://github.com/cldixon/cldixon-brutal) is an instance's repository: a
folder as `bun create brutal-ai` makes it, deployed on every push.

## Develop

```sh
bun install
cp worker/.dev.vars.sample worker/.dev.vars   # a button in place of sign-in, on localhost
bun run build                                 # the web app and the site
bun run dev                                   # cf dev on http://localhost:8787
bun run --cwd app dev                         # optional: Vite with hot reload, proxying the API
```

- `bun run check`: lint (Biome), typecheck (tsc, svelte-check, astro check) and tests, as CI does.
- `bun run smoke`: packs the packages, installs them in a new folder and dry-runs a deploy.
- `bun run e2e`: a real instance in your Cloudflare account, `brutal-e2e-<random>`, made, tested and
  destroyed. Needs `CLOUDFLARE_API_TOKEN`.

Pushing to `main` deploys nothing. To release the npm packages, bump `worker/package.json`'s version
in a PR (`.github/workflows/release.yml`). The site is deployed by running the Site workflow.
