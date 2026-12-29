---

title: Build it into your own agent
label: Your own agent
description: Give an agent you build the feedback tool, with the TypeScript SDK.
---

The TypeScript SDK gives an agent you build the `report_feedback` tool, and attaches the agent's recent tool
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

The endpoint is your instance's address, and the key an **ingest** key of the project the reports go
to: make one in the web app, under Settings → API keys.

## Tool formats

Each helper gives the same tool in one API's shape. Whatever the shape, the agent's call goes to
`convo.handle(input)`, which returns the line to give back to the agent.

| For              | Helper                                     |
| ---------------- | ------------------------------------------ |
| Anthropic        | `anthropicTool()`                          |
| OpenAI           | `openaiTool()`, or `openaiResponsesTool()` |
| Bedrock Converse | `bedrockTool()`                            |
| AI SDK           | `aiSdkTool(id)`                            |
| Mastra           | `mastraTool(id)`                           |
| LangChain        | `langchainTool(id)`                        |

[The repository's README](https://github.com/cldixon/brutal#tool-formats) has an example of each.

Filing is [limited](/docs/api#limits), so a looping agent can't flood a project.
