/** The files of an owner's instance folder, `brutal.config.json` aside. */

const COMMANDS = [
  "setup",
  "test",
  "projects",
  "keys",
  "status",
  "deploy",
  "update",
  "logs",
  "secrets",
  "access",
  "ci",
  "dev",
  "destroy",
];

export interface Versions {
  /** `@brutal-ai/server`'s version, or a spec to install it from (a path to a tarball). */
  server: string;
  cf: string;
  wrangler: string;
}

export function files(name: string, versions: Versions): Record<string, string> {
  return {
    "package.json": `${JSON.stringify(
      {
        name,
        private: true,
        type: "module",
        scripts: {
          brutal: "brutal",
          ...Object.fromEntries(COMMANDS.map((c) => [c, `brutal ${c}`])),
        },
        dependencies: {
          "@brutal-ai/server": versions.server,
          cf: versions.cf,
          wrangler: versions.wrangler,
        },
      },
      null,
      2,
    )}\n`,
    "cloudflare.config.ts": `import { defineBrutal } from "@brutal-ai/server/config";

// Your settings are in brutal.config.json, which \`bun run setup\` writes.
export default defineBrutal({ dir: import.meta.dirname });
`,
    "wrangler.config.ts": `export { default } from "@brutal-ai/server/wrangler";\n`,
    ".gitignore": "node_modules/\n.cloudflare/\n.wrangler/\n.dev.vars\n.env\n",
    ".github/workflows/deploy.yml": WORKFLOW,
    ".github/dependabot.yml": DEPENDABOT,
    "README.md": readme(name),
    "AGENTS.md": AGENTS,
  };
}

/** A pull request for each new Brutal, with no wait: merging it deploys, tested (WORKFLOW). */
const DEPENDABOT = `# When a new Brutal is released, GitHub opens a pull request here that updates to it. Merging it
# deploys it. Delete this file to update only by hand, with \`bun run update\`.
version: 2
updates:
  - package-ecosystem: bun
    directory: /
    schedule:
      interval: daily
    # cf and wrangler follow by themselves: \`brutal deploy\` installs the ones a release needs.
    allow:
      - dependency-name: "@brutal-ai/server"
    # Dependabot waits three days after a release unless told otherwise.
    cooldown:
      default-days: 3
      exclude: ["@brutal-ai/server"]
`;

/** Deploys on push to main. The token reaches only the deploy step; actions are pinned. */
const WORKFLOW = `name: Deploy

# Deploys this Brutal instance on every push to main, once the repository has the secrets
# CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (\`bun run ci\` makes the token and sets both).
# Without them it skips with a notice. After each deploy it files, reads and deletes a test report;
# if that fails, it puts back the version that ran before, and this run fails.
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      # Whether the token is set, not the token.
      HAS_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN != '' }}
      CF_SEND_TELEMETRY: "false"
    steps:
      - name: No token, no deploy
        if: env.HAS_TOKEN != 'true'
        run: echo "::notice::Not deploying. Run \\\`bun run ci\\\`, or add the CLOUDFLARE_API_TOKEN secret."
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6.1.0
        if: env.HAS_TOKEN == 'true'
        with:
          persist-credentials: false
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
        if: env.HAS_TOKEN == 'true'
      - run: bun install --frozen-lockfile
        if: env.HAS_TOKEN == 'true'
      - name: Deploy
        if: env.HAS_TOKEN == 'true'
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
        run: bun run deploy --check
`;

/** What a coding agent opening the folder needs, and nothing the docs already say. */
const AGENTS = `# A Brutal instance

This folder deploys one [Brutal](https://thatsbrutal.fyi) instance to its owner's Cloudflare
account. It holds only settings: the code is the published \`@brutal-ai/server\` package, so change
Brutal in its own repository, never here.

- Read https://thatsbrutal.fyi/docs/deploy.md before setting it up, and
  https://thatsbrutal.fyi/docs.md to connect agents to it.
- \`bun run status\` says what exists. \`bun run brutal help\` lists every command.
- Never edit \`access\` in \`brutal.config.json\`: \`bun run setup\` writes it.
- \`bun run destroy\` deletes every report for good. Run it only when the owner asks for that.
- Keys are shown once. Write them to a file git ignores with \`--env-file .env\`, not to the chat.
`;

function readme(name: string): string {
  return `# ${name}

A [Brutal](https://thatsbrutal.fyi) instance, in your own Cloudflare account: agents report what's
wrong with the tools they use; you and your coding agents read it and fix it. Its settings are in
\`brutal.config.json\`; the code is
[\`@brutal-ai/server\`](https://www.npmjs.com/package/@brutal-ai/server).

| Command                                        | What it does                                           |
| ---------------------------------------------- | ------------------------------------------------------ |
| \`bun run setup\`                                | Check the account, make what is missing, and deploy    |
| \`bun run test\`                                 | File, read and delete a report, to prove it works      |
| \`bun run projects create "My agent"\`           | Make a project: one per agent or tool                  |
| \`bun run keys create --kind ingest\`            | A key for the agent that reports (\`read\`: for you)     |
| \`bun run status\`                               | The URL, the versions, the owner                       |
| \`bun run update\`                               | Move to the latest version and deploy it               |
| \`bun run ci\`                                   | Deploy on every push to \`main\`                         |
| \`bun run destroy\`                              | Delete it from Cloudflare, after listing what goes     |

\`bun run brutal help\` lists the rest. The guide is at https://thatsbrutal.fyi/docs.
`;
}
