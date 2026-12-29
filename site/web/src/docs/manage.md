---

title: Maintain over time
label: Own
description: Update, deploy on push, connect GitHub or Linear, and remove an instance.
order: 4
---

Run these in the instance's folder. `bun run brutal help` lists every command.

## See how it stands

`bun run status` says where it is, which version runs and who owns it. `bun run logs` follows its
live logs.

## Update

```sh
bun run update
```

This installs the latest version, deploys it, and changes `package.json` and `bun.lock` for you to
commit. The database updates itself on the first request.

If the folder is on GitHub and [deploys on push](#deploy-on-push), GitHub does this for you: when a
new Brutal comes out, Dependabot opens a pull request that updates to it, and merging it deploys it.
`.github/dependabot.yml` sets that up. Delete it to update only by hand.

The instance checks npm once a day while you use it, and Settings says when a newer version is out,
with its release notes. If the folder is a GitHub repository, **Update** there opens the pull request
Dependabot made for it. The instance can't update itself: it holds no key that could deploy.

## Deploy on push

Push the folder to a GitHub repository, private if you'd rather not show its settings, then:

```sh
bun run ci
```

It opens Cloudflare's token page with the permissions filled in, reads the token without showing it,
and stores it as the repository's secret with `gh`, or says how to by hand. From then on every push
to `main` deploys.

Each of those deploys is then tested, by filing, reading and deleting a report. If that fails, the
version that ran before is put back and the run on GitHub fails, so you hear about it. Only the code
goes back, not the database. `bun run deploy --check` does the same by hand.

## Change the name or the domain

`bun run setup --domain <host>` moves the instance to another domain and corrects Cloudflare Access.
Its old address stops answering, so agents and connected apps need the new one. Changing the Worker's
name makes a new, empty instance instead.

## How long reports are kept

Until you delete them, unless you set one on the project's Settings tab: then reports older than that
many days are deleted once a day.

## Issues in GitHub and Linear

Optional: with an app of your own registered at GitHub or Linear, a report's page gets a **Create
issue** button. First make the key that encrypts the connections:

```sh
bun run secrets set INTEGRATIONS_KEY
```

**GitHub.** Settings → Developer settings → GitHub Apps → New GitHub App:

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

**Linear.** Settings → API → OAuth applications → New, with the callback URL
`https://brutal.example.com/api/integrations/linear/callback`:

```sh
bun run secrets set LINEAR_CLIENT_ID
bun run secrets set LINEAR_CLIENT_SECRET
```

Then connect them in the web app, under Settings → GitHub or Linear, which also shows these steps with
your own callback URLs and the secrets still missing.

## Run it on your machine

`bun run dev` runs the instance at `http://localhost:8787`, with its own local data and a button in
place of sign-in. It needs no Cloudflare account.

## Remove it

```sh
bun run destroy
```

It lists what it will delete, every report included, and asks you to type the Worker's name. It
leaves anything that isn't the instance's own.
