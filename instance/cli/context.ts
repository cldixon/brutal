/** What the `brutal` commands reach the world through, and the helpers they share. */
import { join } from "node:path";
import { type Deployment, loadConfig, resolveDeployment } from "../../worker/settings.ts";
import { type Api, cfApi } from "./access-app.ts";
import { d1Id, type Run } from "./cf.ts";
import { remoteD1 } from "./d1.ts";

export interface Ctx {
  /** The owner's folder. */
  dir: string;
  /** The package's own folder. */
  pkgDir: string;
  env: Record<string, string | undefined>;
  log(line: string): void;
  /** cf for a JSON answer (cf.ts: retried, its output kept from the terminal). */
  cf: Run;
  /**
   * A command with this terminal (cf deploy, cf dev); its output is also returned. `quiet` keeps
   * the output from the terminal.
   */
  run(cmd: string[], opts?: { quiet?: boolean }): Promise<{ code: number; output: string }>;
  /** A command run quietly, `input` on its stdin (gh, git): never echoes what it is given. */
  exec(cmd: string[], opts?: { input?: string }): Promise<{ code: number; output: string }>;
  /** Asks one question; `secret` hides the answer. Null when there is no terminal. */
  ask(question: string, opts?: { secret?: boolean }): string | null;
  /**
   * Cloudflare's API with CLOUDFLARE_API_TOKEN, for the calls cf has no command for; null
   * without a token (a `cf auth login` session).
   */
  tokenApi(): Promise<Api | null>;
  /** Requests to the instance itself (`brutal test`). */
  fetch(input: string, init?: RequestInit): Promise<Response>;
  sleep(ms: number): Promise<void>;
  /** Opens a URL in the browser, where there is one. */
  open(url: string): Promise<void>;
  /** Reads a file; null when there is none. */
  readFile(path: string): string | null;
  writeFile(path: string, text: string): void;
}

/** An error the CLI reports as it is, with exit code 1. */
export class CliError extends Error {}

export const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0] ?? "";

export function deployment(ctx: Ctx): Deployment {
  try {
    return resolveDeployment(loadConfig(ctx.dir, { env: ctx.env }));
  } catch (e) {
    throw new CliError(`${(e as Error).message}\nRun \`bun run setup\` to write it.`);
  }
}

/** Whether this runs in CI, where logs may be public and nothing is asked. */
export function inCi(env: Ctx["env"]): boolean {
  const ci = env.CI?.trim().toLowerCase();
  return !!ci && ci !== "0" && ci !== "false";
}

export interface Args {
  /** `--name value` or `--name=value`; "" when given with no value. */
  flags: Record<string, string>;
  /** `--name` switches that take no value. */
  on: Set<string>;
  rest: string[];
}

/**
 * Reads a command's arguments: `values` are flags that take a value, `switches` ones that don't.
 * An unknown flag is an error rather than ignored, so a mistyped one never does something else.
 */
export function parseArgs(argv: string[], values: string[], switches: string[] = []): Args {
  const out: Args = { flags: {}, on: new Set(), rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      out.rest.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq < 0 ? undefined : eq);
    if (switches.includes(name) && eq < 0) {
      out.on.add(name);
    } else if (!values.includes(name)) {
      const known = [...values, ...switches].map((n) => `--${n}`).join(", ");
      throw new CliError(`Unknown option ${arg}.${known ? ` This command takes ${known}.` : ""}`);
    } else if (eq >= 0) {
      out.flags[name] = arg.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      const has = next !== undefined && !next.startsWith("--");
      out.flags[name] = has ? next : "";
      if (has) i++;
    }
  }
  return out;
}

export interface PackageJson {
  name?: string;
  version?: string;
  peerDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}

export function packageJson(ctx: Ctx, dir: string): PackageJson | null {
  const text = ctx.readFile(join(dir, "package.json"));
  return text ? (JSON.parse(text) as PackageJson) : null;
}

/** The installed @brutal-ai/server's version, or null when run from the repository. */
export function installedVersion(ctx: Ctx): string | null {
  const pkg = packageJson(ctx, ctx.pkgDir);
  return pkg?.name === "@brutal-ai/server" ? (pkg.version ?? null) : null;
}

/** Adds exact versions to the owner's folder. */
export async function bunAdd(ctx: Ctx, specs: string[]): Promise<void> {
  if ((await ctx.run(["bun", "add", "--exact", ...specs])).code !== 0) {
    throw new CliError(`bun add ${specs.join(" ")} failed.`);
  }
}

/**
 * Installs the cf and wrangler that the installed @brutal-ai/server was tested with (its peer
 * dependencies) where the folder pins or holds others, as it does once Dependabot has updated only
 * @brutal-ai/server. cf runs the wrangler at the top of the owner's own node_modules, so the
 * package can't bring its own. Resolves to whether anything changed.
 */
export async function matchTools(ctx: Ctx): Promise<boolean> {
  const peers = packageJson(ctx, ctx.pkgDir)?.peerDependencies ?? {};
  const own = packageJson(ctx, ctx.dir)?.dependencies ?? {};
  const wrong = Object.entries(peers).filter(
    ([name, version]) =>
      own[name] !== version ||
      packageJson(ctx, join(ctx.dir, "node_modules", name))?.version !== version,
  );
  if (!wrong.length) return false;
  await bunAdd(
    ctx,
    wrong.map(([name, version]) => `${name}@${version}`),
  );
  return true;
}

/**
 * Fetches from the instance. For its first half minute or so a new address is unknown to some of
 * Cloudflare's servers, which answer with a 404 (or 503) page of their own while others already
 * run the Worker. Those requests never reached it, so they are sent again. A 404 or
 * 503 of the Worker's own has `nosniff` (worker/src/app.ts), and is final.
 */
export async function reach(
  { fetch, sleep }: Pick<Ctx, "fetch" | "sleep">,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, init);
    const cloudflares = [404, 503].includes(r.status) && !r.headers.has("x-content-type-options");
    if (!cloudflares || attempt === 15) return r;
    await sleep(2000);
  }
}

/** The instance's accounts database, or null when it has none yet. */
export async function accountsDb(ctx: Ctx, d: Deployment): Promise<D1Database | null> {
  const id = await d1Id(d.d1, ctx.cf);
  return id ? remoteD1(cfApi(ctx.cf), id) : null;
}

/** The Worker as `cf workers get` answers. */
export interface WorkerInfo {
  deployed_on?: string | null;
  subdomain?: { enabled?: boolean; url?: string };
}

/** The Worker of this name, or null when there is none. */
export async function workerInfo(ctx: Ctx, name: string): Promise<WorkerInfo | null> {
  try {
    return JSON.parse(await ctx.cf(["workers", "get", name])) as WorkerInfo | null;
  } catch (e) {
    if (/\b10007\b|\b10090\b|\b404\b|not found|does not exist/i.test(String(e))) return null;
    throw e;
  }
}

/** Where the instance answers: its domain, or its Worker's workers.dev address; null if neither. */
export async function instanceUrl(ctx: Ctx, d: Deployment): Promise<string | null> {
  if (d.host) return `https://${d.host}`;
  const url = (await workerInfo(ctx, d.name))?.subdomain?.url;
  return url ? new URL(url).origin : null;
}
