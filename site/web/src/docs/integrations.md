---

title: Issues in GitHub and Linear
label: GitHub and Linear
description: Create an issue from a report, with an app of your own at GitHub or Linear.
---

Optional: with an app of your own registered at GitHub or Linear, a report's page gets a **Create
issue** button.

Run these in the instance's folder. First make the key that encrypts the connections:

```sh
bun run secrets set INTEGRATIONS_KEY
```

## GitHub

In GitHub, Settings → Developer settings → GitHub Apps → New GitHub App:

- Callback URL: `https://brutal.example.com/api/integrations/github/callback`
- Webhook: off
- Repository permissions: Issues, Read and write. Nothing else

Generate a client secret, install the app on the repositories you want, then set the three values.
Each command asks for its value, or takes it from an environment variable of the same name:

```sh
bun run secrets set GITHUB_APP_CLIENT_ID
bun run secrets set GITHUB_APP_CLIENT_SECRET
bun run secrets set GITHUB_APP_SLUG
```

The slug is the last part of the app's address, `github.com/apps/<slug>`.

## Linear

In Linear, Settings → API → OAuth applications → New, with the callback URL
`https://brutal.example.com/api/integrations/linear/callback`:

```sh
bun run secrets set LINEAR_CLIENT_ID
bun run secrets set LINEAR_CLIENT_SECRET
```

## Connect

Then connect them in the web app, under Settings → GitHub or Linear, which also shows these steps with
your own callback URLs and the secrets still missing.
