/** `brutal status`, `logs`, `update`, `secrets`, `ci` and `destroy` (after Tempra's CLI). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deployment } from "../../worker/settings.ts";
import { instanceOwner } from "../../worker/src/accounts.ts";
import { cfApi, SIGN_IN_PATH } from "./access-app.ts";
import { cfReason } from "./cf.ts";
import {
  accountsDb,
  CliError,
  type Ctx,
  deployment,
  inCi,
  installedVersion,
  packageJson,
  parseArgs,
} from "./context.ts";
import { mcpUrls } from "./data.ts";
import { notOurs, type Ownership, ownership } from "./ownership.ts";
import { cloudflareAccount, findZone } from "./setup.ts";

const PACKAGE = "@brutal-ai/server";

// ------------------------------------------------------------------ status

/** The version a Worker runs, from the tag `brutal deploy` gives each one, or null. */
async function deployedVersion(ctx: Ctx, worker: string): Promise<string | null> {
  const versions = JSON.parse(
    await ctx.cf(["workers", "versions", "list", "--worker-id", worker, "--per-page", "20"]),
  ) as { annotations?: Record<string, string> }[];
  // Newest first. A secret's change makes a version with no tag: its code is the last tagged one's.
  for (const v of versions) {
    const tag = v.annotations?.["workers/tag"];
    if (tag?.startsWith("v")) return tag.slice(1);
  }
  return null;
}

/** What exists of the instance and how it stands. Reads only. */
export async function status(ctx: Ctx, argv: string[]): Promise<void> {
  const { on } = parseArgs(argv, [], ["json"]);
  const d = deployment(ctx);
  const [{ worker }, db] = await Promise.all([ownership(ctx, d), accountsDb(ctx, d)]);
  const [running, owner] = await Promise.all([
    worker.exists ? deployedVersion(ctx, d.name).catch(() => null) : null,
    db ? instanceOwner(db).catch(() => null) : null,
  ]);
  const url = !worker.exists
    ? null
    : d.host
      ? `https://${d.host}`
      : worker.url
        ? new URL(worker.url).origin
        : null;
  const facts = {
    worker: d.name,
    url,
    deployed: worker.exists,
    running,
    installed: installedVersion(ctx),
    owner: owner?.email ?? null,
    access: d.access?.team ?? null,
    ...(url && { mcp: mcpUrls(url) }),
  };
  if (on.has("json")) return ctx.log(JSON.stringify(facts, null, 2));
  const lines: [string, string][] = [
    ["Worker", `${d.name}${worker.exists ? "" : ": not deployed, run `bun run setup`"}`],
    ["URL", url ?? "none yet"],
    ["Running", running ? `${PACKAGE} ${running}` : "unknown"],
    ["Installed", facts.installed ?? "unknown"],
    ["Owner", owner?.email ?? "none yet"],
    ["Sign-in", d.access ? `Cloudflare Access (${d.access.team})` : "not set up"],
  ];
  if (url) lines.push(["Feedback", mcpUrls(url).feedback], ["Review", mcpUrls(url).review]);
  ctx.log(lines.map(([k, v]) => `${k.padEnd(10)}${v}`).join("\n"));
  if (worker.exists && worker.ours !== true) ctx.log(`\nCareful: ${worker.why}.`);
  if (facts.installed && running && facts.installed !== running) {
    ctx.log(`\n${facts.installed} is installed but ${running} runs: \`bun run deploy\`.`);
  }
}

// ------------------------------------------------------------------ logs, update

/** Live logs. cf has no live tail, so this is wrangler's, which has a login of its own. */
export async function logs(ctx: Ctx, argv: string[]): Promise<number> {
  const d = deployment(ctx);
  if (!ctx.env.CLOUDFLARE_API_TOKEN) {
    ctx.log("If wrangler asks you to sign in, run `bunx wrangler login` once. Ctrl-C stops.");
  }
  return (await ctx.run(["bunx", "wrangler", "tail", d.name, "--format", "pretty", ...argv])).code;
}

/**
 * Moves the folder to the latest version (or the one given), with cf and wrangler at the versions
 * it pins, then deploys with the new package's own CLI.
 */
export async function update(ctx: Ctx, argv: string[]): Promise<number> {
  const { rest } = parseArgs(argv, []);
  const wanted = rest[0] ?? "latest";
  deployment(ctx);
  const before = installedVersion(ctx);
  const add = async (specs: string[]) => {
    if ((await ctx.run(["bun", "add", "--exact", ...specs])).code !== 0) {
      throw new CliError(`bun add ${specs.join(" ")} failed.`);
    }
  };
  await add([`${PACKAGE}@${wanted}`]);
  const peers = packageJson(ctx, ctx.pkgDir)?.peerDependencies ?? {};
  const own = packageJson(ctx, ctx.dir)?.dependencies ?? {};
  const pins = Object.entries(peers).filter(([name, version]) => own[name] !== version);
  if (pins.length) await add(pins.map(([name, version]) => `${name}@${version}`));
  const after = installedVersion(ctx);
  if (before && after === before && !pins.length) {
    ctx.log(`${PACKAGE} ${after} is already installed; nothing to deploy.`);
    return 0;
  }
  ctx.log(`Installed ${PACKAGE} ${after ?? wanted}; deploying it`);
  const { code } = await ctx.run(["bunx", "brutal", "deploy"]);
  if (code === 0) ctx.log("Commit package.json and bun.lock.");
  return code;
}

// ------------------------------------------------------------------ secrets

/** The secrets an instance reads, all for creating GitHub and Linear issues from reports. */
export const KNOWN_SECRETS = [
  "INTEGRATIONS_KEY",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_APP_SLUG",
  "LINEAR_CLIENT_ID",
  "LINEAR_CLIENT_SECRET",
];

export async function secrets(ctx: Ctx, argv: string[]): Promise<void> {
  const { rest } = parseArgs(argv, []);
  const [sub = "list", name] = rest;
  const d = deployment(ctx);
  const list = async () =>
    (
      JSON.parse(await ctx.cf(["workers", "secrets", "list", "--worker", d.name])) as {
        name: string;
      }[]
    ).map((s) => s.name);
  if (sub === "list") {
    ctx.log((await list()).join("\n") || "(none)");
    return;
  }
  if (sub !== "set") throw new CliError("Use `secrets list` or `secrets set <NAME>`.");
  if (!name || !KNOWN_SECRETS.includes(name)) {
    throw new CliError(`Brutal reads these secrets: ${KNOWN_SECRETS.join(", ")}.`);
  }
  let value = (ctx.env[name] ?? "").trim();
  if (!value && name === "INTEGRATIONS_KEY") {
    // Ours to make up, once: changing it would make every stored connection unreadable.
    if ((await list()).includes(name)) {
      throw new CliError(
        "INTEGRATIONS_KEY is already set; a new one would disconnect GitHub and Linear. To replace it anyway, set $INTEGRATIONS_KEY (base64 of 32 bytes).",
      );
    }
    value = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  }
  value ||= ctx.ask(`${name}:`, { secret: true })?.trim() ?? "";
  if (!value) throw new CliError(`No value for ${name}: set $${name}, or run this in a terminal.`);
  await setSecret(ctx, d.name, name, value);
  ctx.log(`Set ${name} on ${d.name}.`);
}

/**
 * Sets a secret, its value in a file only this user can read rather than on cf's command line,
 * where other processes could see it. A failure never repeats the value.
 */
async function setSecret(ctx: Ctx, worker: string, name: string, value: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "brutal-secret-"));
  try {
    const file = join(dir, "value");
    writeFileSync(file, value, { mode: 0o600 });
    await ctx.cf(
      ["workers", "secrets", "update", name, "--worker", worker, "--type", "secret_text"].concat(
        "--text",
        `@${file}`,
      ),
    );
  } catch (e) {
    throw new CliError(`Could not set ${name}: ${cfReason(e).split(value).join("…")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ ci

/** What `brutal deploy` needs of an API token. Nothing for Access: a deploy never calls it. */
const TOKEN_PERMISSIONS = [
  ["workers_scripts", "Account: Workers Scripts Edit"],
  ["workers_kv_storage", "Account: Workers KV Storage Edit"],
  ["d1", "Account: D1 Edit"],
] as const;
const DOMAIN_PERMISSION = ["workers_routes", "Zone: Workers Routes Edit"] as const;

/** The dashboard's token page with the permissions, account and zone filled in. */
export function tokenUrl(name: string, accountId: string, zoneId: string | null | undefined) {
  const wanted = [...TOKEN_PERMISSIONS, ...(zoneId === undefined ? [] : [DOMAIN_PERMISSION])];
  const params = new URLSearchParams({
    permissionGroupKeys: JSON.stringify(wanted.map(([key]) => ({ key, type: "edit" }))),
    accountId,
    ...(zoneId && { zoneId }),
    name,
  });
  return `https://dash.cloudflare.com/profile/api-tokens?${params}`;
}

/**
 * Deploy on push: opens Cloudflare's token page filled in, reads the token without showing it,
 * and stores it with the account's id as the GitHub repository's secrets (or says how to).
 */
export async function ci(ctx: Ctx, argv: string[]): Promise<void> {
  parseArgs(argv, []);
  const d = deployment(ctx);
  const account = await cloudflareAccount(ctx);
  if (typeof account === "string") throw new CliError(account);
  const zone = d.host ? await findZone(ctx, d.host, account.id).catch(() => null) : undefined;
  const url = tokenUrl(
    `Brutal deploy (${d.name})`,
    account.id,
    d.host ? (zone?.id ?? null) : undefined,
  );
  const labels = [...TOKEN_PERMISSIONS, ...(d.host ? [DOMAIN_PERMISSION] : [])];
  ctx.log(
    `Create a Cloudflare API token here; the permissions are filled in:\n\n  ${url}\n\n${labels.map(([, l]) => `  - ${l}`).join("\n")}\n`,
  );
  await ctx.open(url);
  const token = ctx.ask("Paste the token (hidden):", { secret: true })?.trim();
  const byHand = `In the GitHub repository's settings (Secrets and variables, Actions) add:\n  - CLOUDFLARE_API_TOKEN: the token\n  - CLOUDFLARE_ACCOUNT_ID: ${account.id}\nThen every push to main deploys.`;
  if (!token) {
    ctx.log(byHand);
    return;
  }
  const secret = (name: string, input: string) =>
    ctx.exec(["gh", "secret", "set", name], { input });
  const stored =
    (await secret("CLOUDFLARE_API_TOKEN", token)).code === 0 &&
    (await secret("CLOUDFLARE_ACCOUNT_ID", account.id)).code === 0;
  ctx.log(
    stored
      ? "Stored both secrets. Every push to main now deploys."
      : `gh could not store it. ${byHand}`,
  );
}

// ------------------------------------------------------------------ destroy

interface Doomed {
  what: string;
  args: string[];
}

/** The instance's OAuth KV namespace: cf titles it after the Worker. */
async function kvFound(ctx: Ctx, d: Deployment): Promise<{ id: string } | null> {
  for (let page = 1; ; page++) {
    const batch = JSON.parse(
      await ctx.cf(["kv", "namespaces", "list", "--per-page", "100", "--page", String(page)]),
    ) as { id: string; title: string }[];
    const hit = batch.find((n) => n.title === d.kvTitle);
    if (hit || batch.length < 100) return hit ?? null;
  }
}

/**
 * Deletes the instance from Cloudflare: its Worker (and with it every report), Access application
 * and policy, KV namespace and database, found by the names the instance gives them. It lists
 * them first and asks for the Worker's name; what isn't provably the instance's is left and said.
 */
export async function destroy(ctx: Ctx, argv: string[]): Promise<void> {
  const { flags, on } = parseArgs(argv, ["yes"], ["dry-run"]);
  const dryRun = on.has("dry-run");
  if (inCi(ctx.env) && !dryRun && flags.yes === undefined) {
    throw new CliError("In CI, destroy only runs with --yes <the Worker's name>.");
  }
  const d = deployment(ctx);
  const found = await ownership(ctx, d);
  const kept: Ownership[] = notOurs(found);
  const doomed: Doomed[] = [];
  const unread: string[] = [];

  if (found.worker.exists && found.worker.ours) {
    doomed.push({
      what: `the Worker ${d.name}, with every project's reports`,
      args: ["workers", "delete", d.name],
    });
  }
  const host = d.host ?? (found.worker.url ? new URL(found.worker.url).host : null);
  try {
    const api = cfApi(ctx.cf);
    const apps = (await api("GET", "/access/apps")) as {
      id: string;
      domain?: string;
      aud?: string;
    }[];
    const app = apps.find(
      (a) =>
        (d.access && a.aud === d.access.aud) || (host && a.domain === `${host}${SIGN_IN_PATH}`),
    );
    if (app) {
      doomed.push({
        what: `the Access application for ${app.domain ?? d.name}`,
        args: ["zero-trust", "access", "applications", "delete", app.id],
      });
    }
    const policies = (await api("GET", "/access/policies")) as { id: string; name: string }[];
    const policy = policies.find((p) => p.name === `${d.name}: sign-in`);
    if (policy) {
      doomed.push({
        what: `the Access policy "${policy.name}"`,
        args: ["zero-trust", "access", "policies", "delete", policy.id],
      });
    }
  } catch (e) {
    if (d.access) unread.push(`Cloudflare Access: ${cfReason(e)}`);
  }
  // Found by its title alone, so it goes only when no stranger's Worker has the instance's name.
  if (!found.worker.exists || found.worker.ours) {
    try {
      const kv = await kvFound(ctx, d);
      if (kv) {
        doomed.push({
          what: `the KV namespace ${d.kvTitle} (connected apps)`,
          args: ["kv", "namespaces", "delete", kv.id],
        });
      }
    } catch (e) {
      unread.push(`KV: ${cfReason(e)}`);
    }
  }
  if (found.d1.id && found.d1.ours) {
    doomed.push({
      what: `the D1 database ${d.d1} (projects and keys)`,
      args: ["d1", "delete", found.d1.id],
    });
  }

  if (unread.length) ctx.log(`Could not look at:\n${unread.map((u) => `  - ${u}`).join("\n")}`);
  if (kept.length) {
    ctx.log(`Left alone:\n${kept.map((k) => `  - ${k.what}: ${k.why}`).join("\n")}`);
  }
  if (!doomed.length) {
    ctx.log(`Nothing of ${d.name} is left to delete.`);
    return;
  }
  ctx.log(
    `This deletes, for good:\n${doomed.map((x) => `  - ${x.what}`).join("\n")}\n\nIt keeps the Zero Trust organization, the zone and this folder.`,
  );
  if (dryRun) return;
  const typed = flags.yes ?? ctx.ask(`\nType the Worker's name, ${d.name}, to delete all of this:`);
  if (typed?.trim() !== d.name) throw new CliError("Nothing was deleted: the name wasn't given.");
  const failed: string[] = [];
  for (const x of doomed) {
    try {
      await ctx.cf([...x.args, "--force"]);
      ctx.log(`Deleted ${x.what}`);
    } catch (e) {
      failed.push(`  - ${x.what}: ${cfReason(e)}`);
    }
  }
  if (failed.length) {
    throw new CliError(`Not everything was deleted; run it again:\n${failed.join("\n")}`);
  }
  ctx.log(`\n${d.name} is gone from Cloudflare.`);
}
