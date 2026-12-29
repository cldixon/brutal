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

The OpenAI tools are not strict: strict mode needs every property in `required`, and most of
this tool's fields are optional.

### Bedrock Converse

With `@aws-sdk/client-bedrock-runtime`:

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

### OpenAI

Chat Completions and Responses both send the arguments as a JSON string:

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

### AI SDK, Mastra and LangChain

These take a zod schema and a function, so their helpers are bound to one conversation and need no
handling of their own:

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

They check the input against the schema first, so a malformed call is refused to the model there, where
`handle` would file it as `other`.

## Limits

Filing is [limited](/docs/api#limits), so a looping agent can't flood a project.
