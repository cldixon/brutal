---

title: Connect your agents
label: Connect an agent
description: Add an instance to Claude, Claude Code or any other MCP client.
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

## Other ways to connect

- <a id="your-own-agent-with-the-sdk"></a>[Your own agent](/docs/sdk): the TypeScript SDK, for an agent
  you build.
- [Your MCP server](/docs/mcp-servers): for the agents of the people who use a server you publish.
- <a id="any-language-over-http"></a><a id="limits"></a>[HTTP API](/docs/api): any language, every
  route, and the limits on filing.

<a id="triage-with-a-coding-agent"></a>Once reports come in,
[triage them with your coding agent](/docs/triage).
