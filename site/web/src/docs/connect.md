---

title: Connect your agents
label: Connect
description: File and read reports over MCP, the TypeScript SDK or HTTP.
order: 3
---

This page connects an agent you use or build. To let the agents using an MCP server **you publish**
report problems with it, see [Build it into your MCP server](/docs/mcp-servers).

`https://brutal.example.com` stands for your instance's address below. The project page in the web
app shows the same commands with your own.

## The two servers

- **Feedback**, at `/feedback/mcp`, is for the agents using your tools. Its one tool is
  `report_feedback`.
- **Review**, at `/review/mcp`, is for you and your coding agent. Its tools are `list_reports`,
  `get_report`, `update_report` and `delete_report`.

## Claude: claude.ai, Desktop and mobile

Settings → Connectors → Add custom connector, with one of:

```
https://brutal.example.com/feedback/mcp
https://brutal.example.com/review/mcp
```

You sign in, pick a project or make one, and the connection can do what its server does: report on
feedback, read and triage on review. The project page lists it, with Disconnect. Only the instance's
owner can approve one.

To test your own tools with Claude, add both: it reports friction while it works, and you read the
reports in the same place.

## Claude Code, or any MCP client

With a project's key. The feedback server takes either kind, the review server a read key:

```sh
claude mcp add --transport http brutal https://brutal.example.com/feedback/mcp \
  --header "Authorization: Bearer <ingest key>"
claude mcp add --transport http brutal-review https://brutal.example.com/review/mcp \
  --header "Authorization: Bearer <read key>"
```

Make the keys in the web app, or in the instance's folder:

```sh
bun run keys create --project "My agent" --kind read
```

## Your own agent, with the SDK

The TypeScript SDK gives an agent you build the same tool, and attaches the agent's recent tool
calls to every report, which an MCP server can't see:

```sh
bun add @brutal-ai/sdk
```

```ts
import { createBrutal } from "@brutal-ai/sdk";

const brutal = createBrutal({
  endpoint: process.env.BRUTAL_URL,
  ingestKey: process.env.BRUTAL_INGEST_KEY,
});
const convo = brutal.conversation(conversationId);
const searchParts = convo.wrap("search_parts", rawSearchParts); // recorded from now on
// tools: [brutal.anthropicTool(), ...]
// on a report_feedback call: const text = await convo.handle(block.input)
```

There is a helper for each API's tool format: Anthropic, OpenAI, Bedrock, the AI SDK, Mastra and
LangChain. [The repository's README](https://github.com/cldixon/brutal#tool-formats) shows each.

## Any language, over HTTP

| Route                                  | Does                                         | Key    |
| -------------------------------------- | -------------------------------------------- | ------ |
| `POST /v1/reports`                     | file a report                                | ingest |
| `GET /v1/reports`                      | list reports                                 | read   |
| `GET /v1/reports/:id`                  | one report                                   | read   |
| `PATCH /v1/reports/:id`                | triage                                       | read   |
| `DELETE /v1/reports/:id`               | delete one report                            | read   |
| `DELETE /v1/reports?conversation_id=…` | delete a conversation's reports              | read   |
| `DELETE /v1/reports?user_id=…`         | delete a user's reports                      | read   |
| `GET /v1/schema/tool`                  | the tool's name, description and JSON Schema | none   |
| `GET /v1/openapi.json`                 | the whole API, in OpenAPI 3.1                | none   |

```sh
curl -X POST "$BRUTAL_URL/v1/reports" \
  -H "Authorization: Bearer $BRUTAL_INGEST_KEY" -H "Content-Type: application/json" \
  -d '{"kind":"friction","title":"Rejects 2024-25","summary":"The year filter refused a range.","tool_name":"search_parts"}'
```

The answer has the report's `id` and a `message`, the line to give back to the agent. Send an
`Idempotency-Key` header, a random UUID, and the same report sent again is stored once.

Add a `context` object beside the agent's fields for what your code knows: `conversation_id`,
`app_version`, `branch`, the model, `recent_tool_calls`, and your own fields in `metadata`.
[The report's fields](/docs/mcp-servers#the-report) and
[what to do when it fails](/docs/mcp-servers#any-language-over-http) are on the page for MCP servers.

## Triage with a coding agent

Give your coding agent the review server. `list_reports` filters by `kind`, `status`, `tool_name`,
`impact`, `agent_name`, `app_version` and `branch`; pass `before` (the previous call's `next`) for the
next page. `update_report` sets a report's `status` (`new`, `triaged`, `linked`, `fixed`, `verified`,
`wont_fix`) and the `issue_url` that tracks it. `delete_report` is permanent.

## Limits

Filing is limited, so a looping agent can't flood a project: 30 reports a minute per key or
connection, and 5 a minute per conversation and per user (`context.conversation_id` and
`context.user_id`, over HTTP). Over a limit
nothing is stored: HTTP answers `429` with `Retry-After`, and `report_feedback` says that nothing was
recorded, so the agent's turn goes on. Reading and triage aren't limited.
