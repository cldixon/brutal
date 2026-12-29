/**
 * `brutal setup`, `deploy`, `access` and `dev` (after Tempra's instance/cli/commands.ts). Every
 * one is safe to run again. Everything that reaches Cloudflare goes through cf, so it runs with
 * the owner's own login (`bunx cf auth login`) or CLOUDFLARE_API_TOKEN.
 */
import { join } from "node:path";
import { type BrutalFile, type Deployment, resolveDeployment } from "../../worker/settings.ts";
import { claimInstance, emailOk, instanceOwner, migrated } from "../../worker/src/accounts.ts";
import {
  cfApi,
  ensureAccessApp,
  ensureZeroTrust,
  PERMISSIONS,
  permissionError,
  SIGN_IN_PATH,
  teamName,
  ZeroTrustByHand,
  zeroTrustByHand,
  zeroTrustTeam,
} from "./access-app.ts";
import { cfReason, findOrCreateD1 } from "./cf.ts";
import { PROPAGATION_DELAYS_MS, workerNotYetVisible } from "./cf-retry.ts";
import { checked } from "./checked.ts";
import {
  accountsDb,
  CliError,
  type Ctx,
  deployment,
  firstLine,
  inCi,
  installedVersion,
  instanceUrl,
  matchTools,
  parseArgs,
} from "./context.ts";
import { remoteD1 } from "./d1.ts";
import { domainTaken, type Found, notOurs, type Ownership, ownership } from "./ownership.ts";
import { askSettings, CONFIG_FILE, settingsText } from "./settings.ts";

/** Good answers in a row that make an address steady. */
const STEADY = 5;

const SUBDOMAIN_PAGE = "https://dash.cloudflare.com/?to=/:account/workers-and-pages";

// ------------------------------------------------------------------ the account

interface Whoami {
  authenticated?: boolean;
  email?: string;
  accounts?: { id: string; name?: string }[];
}

/** Who cf is signed in as, and the one account to use; a string is what the person must do. */
export async function cloudflareAccount(
  ctx: Ctx,
): Promise<{ email: string | null; id: string; name: string } | string> {
  let who: Whoami = {};
  try {
    who = JSON.parse(await ctx.cf(["auth", "whoami"])) as Whoami;
  } catch {
    // Output that doesn't parse means cf has no session to report.
  }
  if (!who.authenticated) {
    return "Not signed in to Cloudflare. A person runs `bunx cf auth login` here (a browser opens), or sets CLOUDFLARE_API_TOKEN.";
  }
  const accounts = who.accounts ?? [];
  const chosen = ctx.env.CLOUDFLARE_ACCOUNT_ID;
  const list = accounts
    .map((a) => `    export CLOUDFLARE_ACCOUNT_ID=${a.id}   # ${a.name ?? ""}`)
    .join("\n");
  if (chosen && accounts.length && !accounts.some((a) => a.id === chosen)) {
    return `CLOUDFLARE_ACCOUNT_ID is not an account this login reaches. It reaches:\n${list}`;
  }
  if (!chosen && accounts.length !== 1) {
    return accounts.length
      ? `This Cloudflare login reaches ${accounts.length} accounts. Pick one, then run it again:\n${list}`
      : "This Cloudflare login reaches no account.";
  }
  const account = accounts.find((a) => a.id === chosen) ?? accounts[0];
  return {
    email: who.email?.trim().toLowerCase() || null,
    id: account?.id ?? chosen ?? "",
    name: account?.name ?? "",
  };
}

/** The account's zone that `host` is on, most specific first, or null. */
export async function findZone(ctx: Ctx, host: string, accountId: string) {
  const parts = host.split(".");
  for (let i = 0; i <= parts.length - 2; i++) {
    const name = parts.slice(i).join(".");
    const zones = JSON.parse(
      await ctx.cf(["zones", "list", "--name", name, "--account-id", accountId]),
    ) as { id: string; name: string; status?: string }[];
    const zone = zones.find((z) => z.name === name);
    if (zone) return zone;
  }
  return null;
}

/**
 * The account's workers.dev subdomain; null when it has none, undefined when it can't be told. cf
 * has no command for it: an API token reads it, and with a login any Worker's URL holds it.
 */
async function workersSubdomain(ctx: Ctx): Promise<string | null | undefined> {
  const api = await ctx.tokenApi();
  if (api) {
    try {
      const r = (await api("GET", "/workers/subdomain")) as { subdomain?: string } | null;
      return r?.subdomain || null;
    } catch (e) {
      if (/\b10007\b|\b404\b/.test(String(e))) return null;
    }
  }
  try {
    const workers = JSON.parse(await ctx.cf(["workers", "list"])) as {
      subdomain?: { url?: string };
    }[];
    for (const w of workers) {
      const sub = w.subdomain?.url?.match(/^https:\/\/[^.]+\.([a-z0-9-]+)\.workers\.dev/i)?.[1];
      if (sub) return sub.toLowerCase();
    }
  } catch {
    // Unknown.
  }
  return undefined;
}

// ------------------------------------------------------------------ checking, before any change

interface Checked {
  /** What is missing, each with what fixes it. Empty: setup can go on. */
  gaps: string[];
  /** What setup is about to do. */
  plan: string[];
  loginEmail: string | null;
  /** The owner already recorded, if any. */
  owner: string | null;
  /** The instance's host when it is known before deploying. */
  host: string | null;
}

const taken = (x: Ownership) =>
  `${x.what.charAt(0).toUpperCase()}${x.what.slice(1)} already exists and ${x.ours === null ? "may not be" : "is not"} this instance's: ${x.why}. Choose another name: \`bun run setup --worker <another>\`.`;

/** Checks the account and reports every gap at once. Reads only. */
async function check(ctx: Ctx, d: Deployment): Promise<Checked> {
  const out: Checked = {
    gaps: [],
    plan: [],
    loginEmail: null,
    owner: null,
    host: d.host ?? null,
  };
  const account = await cloudflareAccount(ctx);
  if (typeof account === "string") {
    out.gaps.push(account);
    return out;
  }
  out.loginEmail = account.email;
  ctx.log(`Cloudflare account: ${account.name || account.id}`);

  let team: string | null = null;
  const [zone, found, sub] = await Promise.all([
    d.host ? findZone(ctx, d.host, account.id).catch(() => null) : null,
    ownership(ctx, d),
    d.host ? undefined : workersSubdomain(ctx),
    zeroTrustTeam(cfApi(ctx.cf)).then(
      (t) => {
        team = t;
      },
      (e) => {
        out.gaps.push(
          permissionError(e)
            ? `Cloudflare refused to show the Zero Trust organization (${cfReason(e)}). Sign in again with \`bunx cf auth login --force\`, or give CLOUDFLARE_API_TOKEN ${PERMISSIONS}.`
            : `The Zero Trust organization could not be read (${cfReason(e)}). ${zeroTrustByHand(teamName(d.name))}`,
        );
      },
    ),
  ] as const);

  if (d.host && !zone) {
    out.gaps.push(
      `${d.host} is not on a zone in this account. Add its domain at https://dash.cloudflare.com/?to=/:account/add-site, or use workers.dev: \`bun run setup --domain ""\`.`,
    );
  } else if (zone?.status && zone.status !== "active") {
    out.gaps.push(`The zone ${zone.name} is ${zone.status}: finish moving it to Cloudflare first.`);
  }
  if (!d.host) {
    if (sub === null) {
      out.gaps.push(
        `This account has no workers.dev subdomain yet. Choose one at ${SUBDOMAIN_PAGE}, or give the instance a domain: \`bun run setup --domain brutal.example.com\`.`,
      );
    } else if (sub) out.host = `${d.name}.${sub}.workers.dev`;
  }
  for (const x of notOurs(found)) out.gaps.push(taken(x));
  if (zone && d.host) {
    const why = await domainTaken(ctx, d, zone.id, found.worker.exists && !!found.worker.ours);
    if (why) out.gaps.push(why);
  }
  if (out.gaps.length) return out;

  if (found.d1.id) out.owner = await ownerIn(ctx, found);
  out.plan.push(
    found.d1.exists ? `update the D1 database ${d.d1}` : `create the D1 database ${d.d1}`,
  );
  if (!team) {
    out.plan.push(
      `create a Zero Trust organization (free), ${teamName(d.name)}.cloudflareaccess.com`,
    );
  }
  out.plan.push(
    `put Cloudflare Access in front of ${out.host ?? `${d.name}.<you>.workers.dev`}${SIGN_IN_PATH}, letting only the owner through`,
    `${found.worker.exists ? "deploy" : "create"} the Worker ${d.name} on ${d.host ?? "workers.dev"}`,
  );
  return out;
}

async function ownerIn(ctx: Ctx, found: Found): Promise<string | null> {
  if (!found.d1.id) return null;
  const db = remoteD1(cfApi(ctx.cf), found.d1.id);
  // A database setup made but never migrated has no owner to read.
  return (await instanceOwner(db).catch(() => null))?.email ?? null;
}

// ------------------------------------------------------------------ setup

/**
 * A new instance in one command: the settings, a check of the account that reports every gap
 * before anything is made, then the database with its owner, the Access application, and one
 * deploy. Run again, it finds what exists and deploys. `--dry-run` stops after the plan.
 */
export async function setup(ctx: Ctx, argv: string[]): Promise<void> {
  const { flags, on } = parseArgs(argv, ["worker", "domain", "email"], ["dry-run"]);
  const path = join(ctx.dir, CONFIG_FILE);
  const saved = ctx.readFile(path);
  const current = saved ? (JSON.parse(saved) as Partial<BrutalFile>) : null;
  let settings: BrutalFile;
  let d: Deployment;
  try {
    // A folder that has its settings is not asked again; flags change them.
    settings = askSettings((q) => (current?.worker ? null : ctx.ask(q)), current ?? {}, flags);
    d = resolveDeployment(settings);
  } catch (e) {
    throw new CliError((e as Error).message);
  }

  ctx.log(`Checking your Cloudflare account for ${d.name}`);
  const checked = await check(ctx, d);
  if (checked.gaps.length) {
    throw new CliError(
      `Nothing was changed. Fix ${checked.gaps.length === 1 ? "this" : "these"} first:\n\n${checked.gaps.map((g) => `  - ${g}`).join("\n")}`,
    );
  }
  const email = checked.owner ?? ownerEmail(ctx, flags.email, checked.loginEmail);
  if (checked.owner && flags.email && flags.email.trim().toLowerCase() !== checked.owner) {
    ctx.log(`${checked.owner} already owns ${d.name}; --email changes nothing.`);
  }
  if (!checked.owner) checked.plan.splice(1, 0, `make ${email} the owner`);
  const plan = checked.plan.map((p) => `  - ${p}`).join("\n");
  if (on.has("dry-run")) {
    ctx.log(`\nSetup would:\n${plan}\n\nNothing was changed.`);
    return;
  }
  ctx.log(`\nAbout to:\n${plan}\n`);
  if (settingsText(settings) !== saved) ctx.writeFile(path, settingsText(settings));

  // The database and its owner before any Worker answers.
  const db = remoteD1(cfApi(ctx.cf), await findOrCreateD1(d.d1, ctx.cf));
  const owner = await claimInstance(await migrated(db), email);
  ctx.log(`${owner.email} owns ${d.name}`);

  // Access before the deploy when the host is known, so one deploy carries the application.
  if (checked.host) await protect(ctx, d, checked.host, owner.email);
  await quietDeploy(ctx);
  const url = await instanceUrl(ctx, d);
  if (!url) throw new CliError("The Worker is deployed, but Cloudflare gives it no address.");
  if (!checked.host) {
    await protect(ctx, d, new URL(url).host, owner.email);
    ctx.log("Deploying again with the Access application");
    await quietDeploy(ctx);
  }

  const up = await answers(ctx, url);
  ctx.log(
    `\n${d.name} is ${up ? "ready" : "deployed, but its address doesn't answer yet (a new domain can take a few minutes)"}.

  Sign in   ${url}   as ${owner.email}; Cloudflare emails you a sign-in code
  Check it  bun run test
  Start     bun run projects create "My agent"`,
  );
}

function ownerEmail(ctx: Ctx, given: string | undefined, login: string | null): string {
  const raw =
    given ??
    ctx.env.BRUTAL_OWNER_EMAIL ??
    ctx.ask(`Your email, to sign in with${login ? ` [${login}]` : ""}:`);
  const email = (raw?.trim() || login || "").toLowerCase();
  if (!email) {
    throw new CliError(
      "Nothing was changed. Whose instance is it? Pass the owner's email: `bun run setup --email you@example.com`.",
    );
  }
  if (!emailOk(email)) throw new CliError(`${email} doesn't look like an email address.`);
  return email;
}

/**
 * Whether the instance answers, waiting up to `ms`: by default two minutes, for a new address. For its first
 * seconds one is live in some of Cloudflare's servers and a 404 in others, so it counts as
 * answering after several good answers in a row, from each MCP server as well.
 */
export async function answers(ctx: Ctx, url: string, ms = 120_000): Promise<boolean> {
  // A new connection each time, to reach other servers.
  const headers = { connection: "close" };
  const status = (path: string, method: string) =>
    ctx.fetch(`${url}${path}`, { method, headers }).then(
      (r) => r.status,
      () => 0,
    );
  const good = async () =>
    (await status("/healthz", "GET")) === 200 &&
    (await status("/feedback/mcp", "POST")) === 401 &&
    (await status("/review/mcp", "POST")) === 401;
  let inRow = 0;
  let waiting = false;
  for (const until = Date.now() + ms; Date.now() < until; ) {
    inRow = (await good()) ? inRow + 1 : 0;
    if (inRow === STEADY) return true;
    if (!inRow && !waiting) ctx.log(`Waiting for ${url} to answer`);
    waiting ||= !inRow;
    await ctx.sleep(inRow ? 500 : 3000);
  }
  return false;
}

// ------------------------------------------------------------------ Cloudflare Access

/** Makes or corrects the Access application for `host` and saves it in the settings file. */
async function protect(ctx: Ctx, d: Deployment, host: string, owner: string, dryRun = false) {
  const api = cfApi(ctx.cf);
  try {
    const zt = await ensureZeroTrust(api, { team: teamName(d.name), name: d.title }, dryRun);
    if (zt.created)
      ctx.log(`${dryRun ? "Would create" : "Created"} the Zero Trust team ${zt.team}`);
    const { team, aud, changes } = await ensureAccessApp(
      api,
      { worker: d.name, host, title: d.title, owner },
      dryRun,
    );
    ctx.log(
      changes.length
        ? `Cloudflare Access: ${dryRun ? "would " : ""}${changes.join("; ")}`
        : `Cloudflare Access is as it should be for ${host}${SIGN_IN_PATH}`,
    );
    if (dryRun || (d.access?.team === team && d.access.aud === aud)) return;
    const path = join(ctx.dir, CONFIG_FILE);
    const file = JSON.parse(ctx.readFile(path) ?? "{}") as BrutalFile;
    ctx.writeFile(path, settingsText({ ...file, access: { team, aud } }));
  } catch (e) {
    if (e instanceof ZeroTrustByHand) throw new CliError(e.message);
    if (permissionError(e)) {
      throw new CliError(
        `Cloudflare refused the Access setup (${cfReason(e)}). Sign in again with \`bunx cf auth login --force\`, or give CLOUDFLARE_API_TOKEN ${PERMISSIONS}.`,
      );
    }
    throw new CliError(`Cloudflare Access: ${firstLine(e)}\n${cfReason(e)}`);
  }
}

/** `access`: only the Access part of setup, for a changed domain or a deleted application. */
export async function access(ctx: Ctx, argv: string[]): Promise<void> {
  const { on } = parseArgs(argv, [], ["dry-run"]);
  const d = deployment(ctx);
  const db = await accountsDb(ctx, d);
  const owner = db && (await instanceOwner(db).catch(() => null));
  const url = await instanceUrl(ctx, d);
  if (!owner || !url) throw new CliError(`${d.name} isn't set up yet: run \`bun run setup\`.`);
  await protect(ctx, d, new URL(url).host, owner.email, on.has("dry-run"));
  if (!on.has("dry-run")) ctx.log("Now deploy, so the Worker checks this application's tokens.");
}

// ------------------------------------------------------------------ deploying

/** cf deploy's tag for a version: what `brutal status` reads back. */
export const versionTag = (version: string) => `v${version}`;

/**
 * Runs cf deploy, tagged with the installed version. The first deploy of a new Worker can upload
 * it and then fail to attach its domain because the Worker isn't visible yet; that is retried.
 */
async function cfDeploy(ctx: Ctx, args: string[], quiet: boolean) {
  if ((await matchTools(ctx)) && !inCi(ctx.env)) {
    ctx.log("Installed the cf and wrangler this version needs: commit package.json and bun.lock.");
  }
  const version = installedVersion(ctx);
  const cmd = ["bunx", "cf", "deploy", ...args, ...(version ? ["--tag", versionTag(version)] : [])];
  for (let attempt = 0; ; attempt++) {
    const result = await ctx.run(cmd, { quiet });
    const wait = PROPAGATION_DELAYS_MS[attempt];
    if (result.code === 0 || wait === undefined || !workerNotYetVisible(result.output)) {
      return result;
    }
    ctx.log(`The new Worker isn't visible yet; deploying again in ${wait / 1000} s`);
    await Bun.sleep(wait);
  }
}

async function quietDeploy(ctx: Ctx): Promise<void> {
  ctx.log("Deploying");
  const { code, output } = await cfDeploy(ctx, [], true);
  if (code === 0) return;
  throw new CliError(`cf deploy failed:\n${output.trim().split("\n").slice(-40).join("\n")}`);
}

/**
 * Deploys what is installed. The Worker migrates its own database, and sign-in is checked by the
 * Worker, so a deploy needs no Access permission: what a CI token may do stays small. With
 * --check it is tested after, and undone if it doesn't work.
 */
export async function deploy(ctx: Ctx, argv: string[]): Promise<number> {
  const { on } = parseArgs(argv, [], ["dry-run", "check"]);
  const d = deployment(ctx);
  const dryRun = on.has("dry-run");
  const run = async () => (await cfDeploy(ctx, dryRun ? ["--dry-run"] : [], false)).code;
  const code = on.has("check") && !dryRun ? await checked(ctx, d, run) : await run();
  if (code === 0 && !dryRun && !d.access) {
    ctx.log("Nobody can sign in yet: run `bun run setup`, which sets up Cloudflare Access.");
  }
  return code;
}

/** The instance on this machine: no account, no Access, sign in with a button. */
export async function dev(ctx: Ctx, argv: string[]): Promise<number> {
  const vars = join(ctx.dir, ".dev.vars");
  if (ctx.readFile(vars) === null) ctx.writeFile(vars, "DEV_SIGNIN=1\n");
  return (await ctx.run(["bunx", "cf", "dev", "--mode", "local", ...argv])).code;
}
