# Integrations: issues in GitHub and Linear

A person connects GitHub or Linear once (Settings → GitHub or Linear, which a report links to), then creates an issue from any report in their projects with **Create issue** on
the report's page. The issue's link is set on the report and its status becomes `linked`.

The code is `worker/src/integrations.ts` (routes, providers, token sealing) and
`worker/src/issue-body.ts` (the issue's title and body). Until the secrets below are set, both
providers show as not set up, with the steps and the secrets still missing, and their routes answer 503; nothing else changes.

## Setup

The owner registers their own GitHub App or Linear application and sets its values as the Worker's
secrets with `brutal secrets set`. The steps are in the docs, under "Issues in GitHub and Linear":
`site/web/src/docs/integrations.md`. The secrets are `INTEGRATIONS_KEY` (32 random bytes, base64: people's
tokens are stored in D1 encrypted with AES-GCM under it, and changing it means reconnecting),
`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `LINEAR_CLIENT_ID` and
`LINEAR_CLIENT_SECRET`. Callback URLs are on the instance's own address.

No GitHub private key is needed: Brutal acts only with the person's user access token, so it can file
issues only in repositories where the app is installed **and** the person has access.

### Local development

Register separate development apps with callback URLs on `http://127.0.0.1:8787` (GitHub and
Linear both accept a loopback http callback) and put the same names in `worker/.dev.vars`.

## How it works

- `GET /api/integrations`: the providers (available or not, the names of the missing secrets, the
  callback URL) and the person's connections (id,
  provider, account, created; never tokens).
- `GET /api/integrations/:provider/connect?return=/path`: stores a random `state` (its hash),
  bound to the session's hash, with a PKCE verifier (S256) for 10 minutes, and redirects to the
  provider.
- `GET /api/integrations/:provider/callback`: the state must be known, unexpired, for this
  provider and this session; it is used up either way. Exchanges the code (with the verifier),
  reads the account's name (GitHub login, Linear workspace), stores the tokens sealed, and
  redirects back to `return` (a path on this site only) with `?integration=connected`.
- `DELETE /api/integrations/:id`: revokes at the provider (GitHub: the app's authorization for
  the person; Linear: the token), then forgets the connection.
- `GET /api/integrations/:id/targets`: GitHub repositories (`/user/installations` and each
  installation's repositories) or Linear teams.
- `GET /api/projects/:project/issue-target`: the project's default, the last target used.
- `POST /api/projects/:project/reports/:id/issue` with `{ integration, target }`: creates the
  issue, sets the report's `issue_url` and status `linked`, and remembers the target.

Tokens close to expiry are refreshed before use, keeping a rotated refresh token; if refreshing
fails the person is asked to reconnect (409).
