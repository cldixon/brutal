---

title: Deploy your instance
label: Deploy
description: Deploy your own Brutal instance on Cloudflare, by hand or by handing this page to a coding agent.
---

One command makes a folder, checks your Cloudflare account, says what it will create, and deploys.
It takes a minute or two.

To have a coding agent do it, give it this line. The page it names is this one, as markdown:

```
Read https://thatsbrutal.fyi/docs/deploy.md and set up Brutal in my Cloudflare account.
```

Your instance has a web app, where you read and triage what agents report about your tools. Here it
is with a few projects:

![The Brutal web app in a browser. A projects table lists a billing MCP server, a docs search and a support agent, each with its new and total reports. Over it, the billing server's reports: a date filter that rejects 2026-Q4, a refund that can't be made for a single line, totals with no currency, each with its tool, kind, impact and status.](/shots/app.png)

## What you need

- [Bun](https://bun.sh) 1.2 or later.
- A Cloudflare account, personal or a team's. The free plan is enough to start.
- A Zero Trust organization in that account, for sign-in. Setup makes one if it can; if Cloudflare
  wants a person to choose the plan first, setup says so with the link.
- Optionally a domain whose zone is in that account. Without one, the instance lives on
  `workers.dev`.

## By hand

```sh
bun create brutal-ai my-brutal
```

It asks for a Worker name, a domain and your email, signs you in to Cloudflare in a browser if you
aren't already, and ends with the address. Open it and sign in with that email: Cloudflare sends you
a sign-in code. Then:

```sh
cd my-brutal
bun run test
```

This files a report as an agent, reads it as a developer and deletes it. If it ends with "works",
[connect your agents](/docs/connect).

`create-brutal` on npm is somebody else's project. The name here is `brutal-ai`.

## For a coding agent

Everything below runs without a terminal to answer questions in: each command takes its answers as
flags, exits 0 only when it worked, and is safe to run again.

### Ask the person first

1. **Which Cloudflare account**, if they have several.
2. **Where it should live**: a domain such as `brutal.example.com` on a zone in that account, or
   `workers.dev`.
3. **The owner's email.** Only this address can sign in. Setup sets the owner once, so confirm it.

### Steps

**1. Make the folder.** This installs packages and touches nothing in Cloudflare.

```sh
bun create brutal-ai my-brutal --domain brutal.example.com --email you@example.com --no-setup
cd my-brutal
```

For `workers.dev`, pass `--domain ""`. The Worker is named after the folder unless you pass
`--worker <name>`.

**2. Check the Cloudflare session.**

```sh
bunx cf auth whoami
```

If it says `"authenticated": false`, the person signs in: ask them to run `bunx cf auth login` in
this folder, which opens a browser. If the login reaches several accounts, set
`CLOUDFLARE_ACCOUNT_ID` to the one they chose.

**3. See the plan.** This changes nothing.

```sh
bun run setup --email you@example.com --dry-run
```

It either lists what it would create, or everything that is missing at once, each with what fixes
it. Show the person the plan before going on: the next step creates things in their account.

**4. Set it up.**

```sh
bun run setup --email you@example.com
```

It ends with "is ready" and the address.

**5. Prove it works.**

```sh
bun run test
```

**6. Make a project and a key** for the agent that will report. `--env-file` writes the address and
the key to that file and doesn't print the key, so it stays out of your transcript. `.env` is already
ignored by git here.

```sh
bun run projects create "My agent"
bun run keys create --project "My agent" --kind ingest --env-file .env
```

Then follow [Connect your agents](https://thatsbrutal.fyi/docs/connect.md), or
[Build it into your MCP server](https://thatsbrutal.fyi/docs/mcp-servers.md) if the reports are to come
from the users of a server they publish. `bun run status --json`
gives the address and both MCP servers' addresses.

**7. Hand over.** Tell the person the address, that they sign in there with their email and a PIN
Cloudflare sends them, and that the folder should be committed to a repository of their own. It holds
no secrets apart from what git ignores.

### Only a person can

- Sign in to Cloudflare (`bunx cf auth login`), or make an API token.
- Finish the Zero Trust onboarding, if Cloudflare asks for a plan.
- Add a domain to Cloudflare, or choose the account's `workers.dev` name.
- Sign in to the web app: the PIN goes to their inbox.
- Decide to run `bun run destroy`, which deletes every report.

### When something is refused

| It says                                           | Do                                                                                                        |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Not signed in to Cloudflare                       | Step 2                                                                                                    |
| This Cloudflare login reaches several accounts    | Ask which, then set `CLOUDFLARE_ACCOUNT_ID`                                                               |
| … is not on a zone in this account                | Ask for another domain, or use `bun run setup --domain ""`                                                |
| … already exists and is not this instance's       | Pick another name: `bun run setup --worker <name>`. Never delete what is there                            |
| … already has DNS records, or belongs to a Worker | Ask the person; another domain is the safe answer                                                         |
| Cloudflare refused the Access setup               | The login or token lacks permission: `bunx cf auth login --force`, or a token with what the message names |
| No Zero Trust organization                        | The person follows the link in the message, then run setup again                                          |
| Its address doesn't answer yet                    | A new domain's certificate can take a few minutes. Run `bun run test` again                               |

### With an API token

In a container or CI with no browser, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Setup
needs these permissions on the account: Workers Scripts, Workers KV Storage, D1 (all Edit); Access:
Apps and Policies, and Access: Organizations, Identity Providers, and Groups (both Edit). With a
domain, also Workers Routes Edit and DNS Read on its zone.

## What it creates

Everything is named after the Worker, and nothing else in the account is touched:

- a Worker, with a Durable Object holding each project's reports
- a D1 database, `<worker>-accounts`, for the owner, projects and keys
- a KV namespace, `<worker>-oauth-kv`, for connected apps
- a Cloudflare Access application and policy over `/sign-in/access`, which let only the owner through
