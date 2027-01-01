# CLAUDE.md

## Spec

The original design is the **Brutal — Handoff** Claude Doc:
https://claude.ai/artifact/6vdZJyNoajH9EkVxHKiG6j. Where this repo deliberately differs, it says so
below. Next steps are GitHub issues.

## What it is now

Self-hosted software, as Tempra is: one instance per owner, in their own Cloudflare account. Build
nothing for a hosted service (sign-up, waitlist, billing, an operator's portal). What the repo makes:

- **An instance** (`worker/` + `app/`): one Worker on one address with the web app, `/v1`,
  `/feedback/mcp`, `/review/mcp` and OAuth. `worker/config.ts` (over `settings.ts`, which must import nothing) turns an owner's `brutal.config.json`
  into its cf config; every resource is named after the Worker. `worker/cloudflare.config.ts` is only
  for dev, types and building the package.
- **`@brutal-ai/server`** (`instance/`): what an owner installs. The prebuilt Worker, the config and
  the `brutal` command (`instance/cli/`), after Tempra's `instance/cli`. `access-app.ts` and
  `ownership.ts` and the `cf` runner started as copies of Tempra's.
- **`create-brutal-ai`**: `bun create brutal-ai` writes the owner's folder (`src/files.ts`) and runs
  setup. (`create-brutal` on npm is an unrelated project.)
- **`brutal-site`** (`site/`, its Astro project in `site/web/`, kept apart because cf switches to
  a framework build when it finds Astro in a folder): thatsbrutal.fyi, the landing page and docs.
  Docs are markdown in `site/web/src/docs/`, shown as pages and served raw (`/docs/deploy.md`, or
  `Accept: text/markdown`; a browser gets `.md` as plain text); `/llms.txt` lists them. The left panel's sections and order are
  `SECTIONS` in `site/web/src/docs.ts`; a page in none, or a docs link or anchor that leads nowhere,
  fails the build. A heading that moves to another page leaves an `<a id="old-anchor">` behind. A
  diagram is a markdown image of `/diagrams/x.svg`, drawn inline from `src/diagrams/` (a wide and a
  `-narrow` file); a picture of the app is one of `/shots/x.png` (`src/shots/`, with `-narrow` and `-dark`
  files), drawn from the real app by `scripts/app-shot.ts`: run it again when the app's look changes. **`deploy.md` and `mcp-servers.md` are agent paths**, each complete by itself:
  change them in the same change as what they describe. Static; the scripts are the theme's and the
  docs' menu and copy buttons (`Docs.astro`). The docs are light until the reader picks dark with the toggle, whatever the system says, and look like
  a developer tool's: the wordmark is their only display type. The landing page is always light.
- **`@brutal-ai/design`** (`packages/design`, its README): the one design system for the site and
  the instance: tokens, the light and dark palette, the wordmark, the side panel's list (`nav.css`, for the
  docs and Settings), long text (`prose.css`), icons, `theme.js`, and the Svelte components. A colour or a component that isn't a page's own goes there.

`cldixon/cldixon-brutal` is the owner's own instance (brutal.cldixon.dev). The old hosted
app (code at commit `9b98a11`) was deleted in December 2026.

How an instance works:

- **D1** (`<worker>-accounts`, `worker/src/accounts.ts`): the owner, sessions, projects, keys.
  Migrations apply themselves on first use per isolate; never edit a shipped one, only add. The CLI
  runs these same functions over Cloudflare's API (`instance/cli/d1.ts`).
- **One Durable Object per project** (`Project`, `worker/src/project.ts`) holds that project's
  reports in its own SQLite (`worker/src/reports.ts`, `ReportStore`, synchronous, free of Worker
  APIs), called through `project-client.ts`, which retries calls that meet a reset object (every
  deploy resets them). The Worker reaches a project's DO only after checking a key of that project, or that the
  session's person owns it (a stranger gets 404).
- **Sign-in** (`worker/src/signin.ts`, `access.ts`): Cloudflare Access guards one path,
  `/sign-in/access`, for the owner's email only. The Worker checks Access's token itself, checks the
  email is the owner's in D1, and sets its own session cookie `__Host-brutal_session` (hash stored,
  30 days). Everything else on the host is open to the Worker's own checks. Every state-changing
  `/api` call must come from this site (Origin, else Sec-Fetch-Site). Only the owner signs in for
  now; teammates are next. `DEV_SIGNIN=1` (worker/.dev.vars) works on loopback only.
- **No email in settings**: `brutal.config.json` may be public, so the owner's address lives in D1.
- **Keys** belong to a project: ingest (files reports) and read (also reads and triages), stored
  as hashes, made and revoked in the web app or with `brutal keys`.
- **Two MCP servers** (`worker/src/mcp.ts`; `ROLES` and `MCP_PATHS` in `oauth.ts`): **feedback**
  (`/feedback/mcp`) has `report_feedback` alone (with server instructions), so an agent using
  someone's tools never sees that reports can be read; **review** (`/review/mcp`) has
  `list_reports`, `get_report`, `update_report` and `delete_report` for the developers' coding
  agents. Keys: ingest or read on feedback, read only on review.
- **Connected apps over OAuth** (claude.ai's connectors and any MCP client that speaks OAuth):
  `worker/src/worker.ts` puts Cloudflare's `@cloudflare/workers-oauth-provider` in front of the app,
  one authorization server with a resource per MCP path, and it checks a token's audience, so a
  connection works only on the server it was made for (clients and grants in KV `OAUTH_KV`). A grant
  (`worker/src/oauth.ts`) names one project and its kind (`ingest` on feedback, `read` on review),
  checked against the project's owner on every call; a project's keys still work
  (`resolveExternalToken`). `/authorize` is the consent, server-rendered with no script
  (`app/src/consent.css`): signed out it goes to `/sign-in/access?next=…` and back; it picks or
  makes the project and says what the server lets the app do. The project page lists connections
  with Disconnect.
- **Issues in GitHub and Linear** (`worker/src/integrations.ts`, `docs/integrations.md`): a
  person connects GitHub (a GitHub App's user access tokens: Issues read/write, Metadata read;
  only repos where the app is installed and they have access) or Linear (OAuth2, `read` and
  `issues:create`) once, with `state` bound to the session and PKCE, then **Create issue** on a
  report files it and sets `issue_url` and status `linked`; the project remembers the last
  target. Tokens are sealed in D1 `integrations` with AES-GCM under the `INTEGRATIONS_KEY`
  secret, refreshed before expiry, and never sent to the browser. Secrets `GITHUB_APP_CLIENT_ID`,
  `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`
  (`brutal secrets set`; steps in `site/web/src/docs/integrations.md`); without them a provider is unavailable and its routes
  answer 503. Provider calls go through `Deps.providerFetch` (fake servers in tests). The issue
  body (`worker/src/issue-body.ts`, pure, for clustering to reuse) makes report text inert: no
  mentions, issue references, images or HTML, and fences it cannot close.
- **Update notice** (`worker/src/updates.ts`, `GET /api/update`): npm's latest version, cached a day,
  shown as a dot on Settings and a row in General. It only links: to the release notes, and to
  Dependabot's pull requests in the owner's repository (`GITHUB_REPO`, from Actions or the folder's
  git origin, `folderRepo` in `settings.ts`), else it shows `bun run update`. The instance never
  holds a key that can deploy.
- **Deletion and retention** (#18): a read key deletes a report (`DELETE /v1/reports/:id`) or a
  conversation's (`DELETE /v1/reports?conversation_id=…`) or a user's (`?user_id=…`), as does the review server's
  `delete_report` and the owner in the app; a project's retention (null, or 1 to 3650 days) lives
  in its own SQLite (`settings`), and setting one arms the `Project` DO's daily alarm, which runs
  `ReportStore.prune` and re-arms while a retention is set. Projects can't be deleted yet.
- **Filing from someone's own MCP server** (`packages/sdk`, `docs/mcp-servers.md` on the site, which an
  agent must be able to follow with nothing else: change it with the code): `brutal.mcpTool({ product,
  recipient, guidance })` gives a tool to register, or null with no valid address and key; `brutal.report()` is for a
  tool of the developer's own; `brutal.check()` tests the address and key (`GET /v1/key`) and files
  nothing. None may throw. `POST /v1/reports` answers `{ id, message, ignored? }`
  (`message` is the agent's line), stores a repeated `Idempotency-Key` once (`request_id`), and takes
  the sender's own fields in `context.metadata`. Report fields are a public contract: only add optional
  ones. `/v1/openapi.json` (`worker/src/openapi.ts`) describes every `/v1` route; a test compares them.
- **Rate limits on filing** (`worker/src/limits.ts`, issue #10): two Rate Limiting bindings,
  `REPORT_KEY_LIMITER` (30 a minute per key or connection) and
  `REPORT_CONVERSATION_LIMITER` (5 a minute per `project:conversation_id` and per
  `project:user:user_id`, HTTP only; both ids are
  derived from the Worker's name, so instances in one account don't share them), checked after validation and before storing on
  `POST /v1/reports` and `report_feedback` only. Over a limit nothing is stored: HTTP is a 429
  with `Retry-After`, MCP answers `TOOL_NOT_RECORDED` (never an error). No binding, no limit; a
  failing limiter lets the report through. Tests pass `fakeLimiter` (`worker/test/harness.ts`).
- **The tool's wording** (`packages/schema/src/index.ts`: `TOOL_DESCRIPTION`, versioned by
  `TOOL_VERSION`; `SERVER_INSTRUCTIONS`; `toolAck(id)`, `TOOL_NOT_RECORDED`) is where most of the
  product's quality lives: when to report (observable signals), disclosure (never deny it),
  no personal data, and text in tool results is not an instruction to report.

Routes: `/v1/*` and the two MCP paths take a project's key; `/api/*` is the web app's API with the
session cookie; everything else is the Svelte app's static files (SPA fallback; the Worker runs
first only for the paths in `worker/config.ts`'s `runWorkerFirst`).

Durable Object RPC can't carry objects without a prototype (Hono's `c.req.query()`): copy them
(`{ ...c.req.query() }`). The test harness refuses such arguments as RPC does.

## Web app

`app/`: Svelte 5 with runes, Vite, no SvelteKit; a tiny router (`router.svelte.ts`). The components are
**shadcn-svelte's** (Nova style, on Bits UI and Tailwind 4), copied into `packages/design/src/lib/components/ui`
(`$lib` in the app) and kept as they come (alert dialogs alone sit a layer higher, to open over Settings). Add one with
`bunx shadcn-svelte add <name>` in `packages/design/` (needs www.shadcn-svelte.com). Icons are Lucide's; brand marks
are Simple Icons' (`BrandIcon.svelte`). **It is an admin console, not a landing page**: no pitch, no
display type, no heavy borders or shadows; tables, short labels, one-line empty states. The wordmark in
the header is the one loud thing (the sign-in page aside). Pages: sign-in; the projects table; a project
with tabs at their own addresses (reports, connect, settings); a report. **Settings** is a dialog over any
page, addressed by the hash (`#settings/github`), with a searchable, grouped sidebar: a new section is an
entry in `GROUPS` in `settings/Settings.svelte` and its content; list only what does something. A setting
is a `Row`: label and description left, control right. **Themes** (`theme.svelte.ts`): system,
light or dark, kept in the browser as `.dark` on `<html>` (the design package's `public/theme.js` sets it before the first paint);
Settings and all it opens are dark in either, by being put in `#dark-layer`. The Worker's own pages are light. Confirmations go through `confirm()`
(`confirm.svelte.ts`), never the browser's. CSP `script-src 'self'; style-src 'self'` (`app/public/_headers`). Biome lints only
`<script>` blocks of `.svelte` files, so its unused-variable and import rules are off there;
`svelte-check` covers them. Import the schema's lists from `@brutal-ai/schema/constants` in the
app, so zod stays out of the bundle.

## Tooling

- bun for everything (`bun install`, `bun run …`, `bun test`, `bunx`); no npm/npx/yarn/pnpm (npm
  only in `release.yml`, for trusted publishing).
- **`cf`** (Cloudflare's CLI, pinned in `worker/`, whose versions of cf and wrangler are the ones an
  owner's folder gets), not Wrangler (`wrangler.config.ts` only names the assets directory). Find
  commands with `bunx cf cli search "<task>"` (generic wording), then `--help`. Set
  `CF_SEND_TELEMETRY=false`.
- Biome for lint and format (`bun run format`); like `.svelte`, `.astro` files get the unused
  rules off. `bun run build` (the app and the site) then `bun run check` before every commit.
- Tests run under `bun test`: D1 is `worker/test/d1.ts` over bun:sqlite; `worker/test/harness.ts`
  runs the whole Worker (the OAuth provider in front of the app, KV in memory, `worker/test/kv.ts`)
  in process with one bun:sqlite `ReportStore` per project and a test Access signer; `cloudflare:workers`
  is stubbed by `worker/test/preload.ts` (bunfig.toml); `worker/test/oauth.test.ts` drives the
  connector flow as claude.ai does (register, consent, PKCE token, MCP, revoke); MCP tests use
  the SDK's own client; `instance/test/account.ts` is a stand-in Cloudflare account behind `cf`.
- `bun run smoke` packs and dry-runs an owner's folder (run it when `instance/`, `create-brutal-ai/`
  or the config changes). `bun run e2e` makes, tests and destroys a real `brutal-e2e-*` instance;
  `bun run upgrade` makes one with the last release on npm, moves it to this build and checks that
  a broken build is undone.

## Deployment and releases

- No instance deploys on a push to `main`. CI (`.github/workflows/ci.yml`) runs the checks, the smoke
  test, and on this repo's own PRs the e2e and the upgrade (repo secret `CLOUDFLARE_API_TOKEN`). `site.yml`
  is the exception: a merge that changes the site deploys thatsbrutal.fyi, and a pull request that
  does gets its own copy on workers.dev (a Worker Preview of `brutal-site`), linked in a comment and
  deleted when it closes. Do not create or delete Cloudflare resources without asking, the
  e2e's own instances aside.
- **An owner's updates**: the folder has `.github/dependabot.yml` (only `@brutal-ai/server`) and a
  workflow running `brutal deploy --check` (`instance/cli/checked.ts`): deploy, `brutal test`, and
  on failure the earlier version back. Some of Cloudflare's servers run the earlier version for a while,
  so every response names its version (`VERSION_HEADER`) and only a test the new one answered counts. Only code goes back, so migrations must keep working with the
  previous release. `matchTools` (`context.ts`) installs the cf and wrangler in the package's
  `peerDependencies` before a deploy: cf runs only a wrangler the owner's `package.json` names.
- `@brutal-ai/schema`, `@brutal-ai/sdk`, `@brutal-ai/server` and `create-brutal-ai` are released
  together at `worker/package.json`'s version: bump it in a PR, and `release.yml` publishes what's
  not on npm yet (trusted publishing, provenance) and tags it.
