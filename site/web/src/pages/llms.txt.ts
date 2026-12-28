import { docs, ORIGIN } from "../docs";

/** The site for agents (llmstxt.org): what Brutal is, where to start, and every page as markdown. */
export const GET = () =>
  new Response(`# Brutal

> Feedback for agents, self-hosted on Cloudflare. An agent calls one tool, report_feedback, when a tool it uses fails, rejects a valid input, returns something wrong, is slow or is missing something. The people who build the tool, and their coding agents, read and triage the reports over a second MCP server.

If you were asked to set Brutal up, read ${ORIGIN}/docs/install.md and follow "For a coding agent". It says what to ask the person first, each command with its flags, how to prove it works, and what only a person can do. The one command is \`bun create brutal-ai\` (not create-brutal, which is an unrelated package).

## Docs

${docs.map((d) => `- [${d.title}](${ORIGIN}${d.path}.md): ${d.description}`).join("\n")}

## Packages

- [create-brutal-ai](https://www.npmjs.com/package/create-brutal-ai): makes an instance's folder and sets it up
- [@brutal-ai/server](https://www.npmjs.com/package/@brutal-ai/server): the instance and its command line
- [@brutal-ai/sdk](https://www.npmjs.com/package/@brutal-ai/sdk): report_feedback for an agent you build, in TypeScript
- [Source](https://github.com/cldixon/brutal)
`);
