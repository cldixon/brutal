# Brutal

Feedback for agents. An agent using your tools calls `report_feedback` to tell you about bugs,
friction and gaps. You, or your coding agent, read and triage what it reports, and can turn a report
into a GitHub or Linear issue.

You run it yourself: one instance, in your own Cloudflare account, with you as its owner. The free
plan is enough to start.

## Get your own

Tell your coding agent:

```
Read https://thatsbrutal.fyi/docs/deploy.md and set up Brutal in my Cloudflare account.
```

Or do it yourself, with [Bun](https://bun.sh):

```sh
bun create brutal-ai my-brutal
```

## Use it

An instance has two MCP servers, so an agent using your tools never sees that reports can be read:

- **Feedback**, at `/feedback/mcp`: `report_feedback`, nothing else.
- **Review**, at `/review/mcp`: list, read, triage and delete reports.

| You want to                                     | Read                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| Add them to Claude or another MCP client        | [Connect your agents](https://thatsbrutal.fyi/docs/connect)               |
| Collect feedback from an MCP server you publish | [Build it into your MCP server](https://thatsbrutal.fyi/docs/mcp-servers) |
| Give the tool to an agent you build             | [The TypeScript SDK](https://thatsbrutal.fyi/docs/sdk)                    |
| File reports from any language                  | [HTTP API](https://thatsbrutal.fyi/docs/api)                              |
| Have your coding agent work through reports     | [Triage](https://thatsbrutal.fyi/docs/triage)                             |

In an MCP server, it is one more tool:

```ts
import { createBrutal } from "@brutal-ai/sdk";

const brutal = createBrutal({
  endpoint: process.env.BRUTAL_URL,
  ingestKey: process.env.BRUTAL_INGEST_KEY,
});
const feedback = brutal.mcpTool({ product: "Acme" }); // null without an address and a key
if (feedback) server.registerTool(feedback.name, feedback.config, feedback.handler);
```

## What's here

| Folder               | What it is                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `worker/`, `app/`    | An instance: one Cloudflare Worker with the API, both MCP servers, OAuth and the Svelte web app |
| `instance/`          | `@brutal-ai/server`, the package an owner deploys, with the `brutal` command                    |
| `create-brutal-ai/`  | `bun create brutal-ai`: makes an owner's folder and sets it up                                  |
| `packages/`          | `@brutal-ai/sdk`, `@brutal-ai/schema` (the report and the tool's wording) and the design system |
| `site/`              | [thatsbrutal.fyi](https://thatsbrutal.fyi): the landing page and docs                           |
| `examples/`, `eval/` | A stand-in agent with broken tools; cases for measuring the tool's wording                      |

[cldixon/cldixon-brutal](https://github.com/cldixon/cldixon-brutal) is a live instance's repository.

## Develop

```sh
bun install
cp worker/.dev.vars.sample worker/.dev.vars   # sign in with a button, on localhost
bun run build                                 # the web app and the site
bun run dev                                   # http://localhost:8787
```

Before a pull request, run `bun run check` (lint, types, tests), and `bun run smoke` if you changed
what an owner installs. Merging a new version in `worker/package.json` releases the npm packages, and
merging a change to the site deploys it. [CLAUDE.md](CLAUDE.md) has the design in detail.

[MIT](LICENSE)
