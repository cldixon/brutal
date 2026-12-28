#!/usr/bin/env bun
/**
 * `bun create brutal-ai [folder]`: makes a folder that deploys a Brutal instance (after Tempra's
 * create-tempra), then runs `brutal setup` in it. The folder holds the owner's settings and a
 * dependency on @brutal-ai/server, and is meant to be its own git repository.
 *
 *   --worker <name>   the Worker's name (default: from the folder's name)
 *   --domain <host>   a custom domain; "" for workers.dev
 *   --email <email>   the owner's email, passed on to setup
 *   --from <spec>     install @brutal-ai/server from <spec> instead of npm (a version, a tarball)
 *   --no-setup        stop after writing and installing the folder
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CliError, parseArgs } from "../../instance/cli/context.ts";
import {
  askSettings,
  CONFIG_FILE,
  settingsText,
  workerNameFrom,
} from "../../instance/cli/settings.ts";
import { files } from "./files.ts";

// Set by scripts/pack.ts.
declare const BRUTAL_VERSION: string;
declare const CF_VERSION: string;
declare const WRANGLER_VERSION: string;

const env: Record<string, string | undefined> = {
  ...process.env,
  CF_SEND_TELEMETRY: process.env.CF_SEND_TELEMETRY ?? "false",
};
const tty = !!process.stdin.isTTY && !process.env.CI;

/** Runs a command in the new folder with this terminal; stops with its exit code if it fails. */
async function run(cmd: string[], cwd: string): Promise<void> {
  const code = await Bun.spawn(cmd, { cwd, env, stdio: ["inherit", "inherit", "inherit"] }).exited;
  if (code !== 0) process.exit(code);
}

/** Whether a command succeeds, its output dropped. */
async function quietly(cmd: string[], cwd: string): Promise<boolean> {
  try {
    return (await Bun.spawn(cmd, { cwd, env, stdio: ["ignore", "ignore", "ignore"] }).exited) === 0;
  } catch {
    return false;
  }
}

async function create(argv: string[]): Promise<void> {
  const { flags, on, rest } = parseArgs(argv, ["worker", "domain", "email", "from"], ["no-setup"]);
  const folder = rest[0] ?? "my-brutal";
  const dir = resolve(folder);
  const name = basename(dir);
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new CliError(`${folder} already exists and isn't empty.`);
  }
  const settings = askSettings(
    (q) => (tty ? prompt(q) : null),
    { worker: workerNameFrom(name) },
    flags,
  );
  const from = flags.from && /^(\.|\/).*\.tgz$/.test(flags.from) ? resolve(flags.from) : flags.from;
  const wanted = files(name, {
    server: from || BRUTAL_VERSION,
    cf: CF_VERSION,
    wrangler: WRANGLER_VERSION,
  });
  wanted[CONFIG_FILE] = settingsText(settings);
  for (const [path, text] of Object.entries(wanted)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  console.log(`Wrote ${folder}`);
  await run(["bun", "install", "--silent"], dir);
  console.log("Installed @brutal-ai/server");
  if (!(await quietly(["git", "rev-parse", "--is-inside-work-tree"], dir))) {
    await quietly(["git", "init", "-q"], dir);
  }

  const email = flags.email ? ["--email", flags.email] : [];
  // With no terminal, setup runs only when nothing is left to ask.
  if (on.has("no-setup") || (!tty && !email.length)) {
    console.log(
      `\nNext: cd ${folder} && bun run setup --email <you@example.com>\nIt checks your Cloudflare account, says what it will create, and deploys. --dry-run only says.`,
    );
    return;
  }
  if (tty && !env.CLOUDFLARE_API_TOKEN && !(await signedIn(dir))) {
    console.log("\nSign in to Cloudflare (a browser window opens):");
    await run(["bunx", "cf", "auth", "login"], dir);
  }
  await run(["bunx", "brutal", "setup", ...email], dir);
  console.log(`\nYour instance lives in ${folder}: commit it, and deploy with \`bun run deploy\`.`);
}

async function signedIn(cwd: string): Promise<boolean> {
  const p = Bun.spawn(["bunx", "cf", "auth", "whoami"], { cwd, env, stderr: "ignore" });
  try {
    return (
      (JSON.parse(await new Response(p.stdout).text()) as { authenticated?: boolean })
        .authenticated === true
    );
  } catch {
    return false;
  }
}

try {
  await create(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
