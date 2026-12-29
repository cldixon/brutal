/**
 * An instance's settings (`brutal.config.json`) and the names that follow from them. Imports
 * nothing, so `create-brutal-ai`, which is installed without cf, can bundle it; config.ts makes
 * the cf config from it.
 */

/** The Cloudflare Access application the owner signs in through. Neither field is a secret. */
export interface AccessSettings {
  /** The Zero Trust team domain, `<team>.cloudflareaccess.com`. */
  team: string;
  /** The application's audience tag. */
  aud: string;
}

/** An instance's `brutal.config.json`. */
export interface BrutalFile {
  /** The Worker's name; also names its database and KV namespace. */
  worker: string;
  /** A custom domain on a zone in the same account. Without one, workers.dev serves it. */
  domain?: string | null;
  /** The instance's name on Cloudflare Access's sign-in page. */
  title?: string;
  /** Written by `brutal setup`. */
  access?: AccessSettings;
}

export const CONFIG_FILE = "brutal.config.json";

/**
 * The response header with the id of the Worker version that answered, which `brutal deploy --check`
 * needs: for a while after a deploy some of Cloudflare's servers still run the version before.
 */
export const VERSION_HEADER = "Brutal-Version";

export const COMPATIBILITY_DATE = "2026-10-01";

/** Settings checked, with every resource named: what the config and the CLI work from. */
export interface Deployment {
  name: string;
  title: string;
  /** The custom domain; unset, workers.dev. */
  host?: string;
  access?: AccessSettings;
  /** The accounts database's name. cf finds it by name, or creates it. */
  d1: string;
  /** The title cf gives the KV namespace it makes for OAUTH_KV, which has no name in config. */
  kvTitle: string;
  limiters: { key: string; conversation: string };
}

const WORKER_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Why `name` is not a Worker name, or null when it is one. */
export function workerNameProblem(name: string): string | null {
  return WORKER_NAME.test(name)
    ? null
    : "A Worker name is lowercase letters, digits and dashes, at most 63, not starting or ending with a dash.";
}

/** Why `domain` is not a hostname, or null when it is one (or blank). */
export function domainProblem(domain: string): string | null {
  return !domain || DOMAIN.test(domain)
    ? null
    : "A domain is a hostname such as brutal.example.com.";
}

/** 32-bit FNV-1a of a string's UTF-16 code units. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * The instance's two rate-limit namespace ids, from its Worker's name. Namespaces are account-wide
 * positive integers, and two Workers that share one share its counters, so the name's hash picks
 * one of 100,000,000 pairs from 1,000,000,000 up: clear of hand-picked small ids, of Tempra's
 * derived ones (10,000,000 to 410,000,000), and under 2^31.
 */
export function limiterNamespaces(worker: string): Deployment["limiters"] {
  const base = 1_000_000_000 + (fnv1a(worker) % 100_000_000) * 2;
  return { key: String(base), conversation: String(base + 1) };
}

function resolveAccess(a: Partial<AccessSettings> | undefined): AccessSettings | undefined {
  const team = a?.team?.trim().toLowerCase() ?? "";
  const aud = a?.aud?.trim() ?? "";
  if (!team && !aud) return undefined;
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) {
    throw new Error(`access.team must be <team>.cloudflareaccess.com, not ${JSON.stringify(team)}`);
  }
  if (!/^[A-Za-z0-9]+$/.test(aud)) {
    throw new Error("access.aud must be the Access application's audience tag");
  }
  return { team, aud };
}

export function resolveDeployment(s: BrutalFile): Deployment {
  const problem = workerNameProblem(s.worker) ?? domainProblem(s.domain ?? "");
  if (problem) throw new Error(`${CONFIG_FILE}: ${problem}`);
  const access = resolveAccess(s.access);
  return {
    name: s.worker,
    title: s.title || "Brutal",
    ...(s.domain && { host: s.domain }),
    ...(access && { access }),
    d1: `${s.worker}-accounts`,
    kvTitle: `${s.worker}-oauth-kv`,
    limiters: limiterNamespaces(s.worker),
  };
}

type Env = Record<string, string | undefined>;

/** Node's modules and environment, reached by hand: the Worker's types have no Node. */
export const proc = () =>
  (
    globalThis as {
      process?: { env: Env; argv: string[]; getBuiltinModule?: (id: string) => unknown };
    }
  ).process;
const processEnv = (): Env => proc()?.env ?? {};

interface Fs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: "utf-8"): string;
}

const REPO = /^[\w-]+\/[\w.-]+$/;

/**
 * The GitHub repository (`owner/name`) an instance's folder is in, or "": where GitHub Actions says
 * it runs, else the `origin` in the folder's git config. Only the name is taken, never a
 * credential in the URL.
 */
export function githubRepo(env: Env, gitConfig: string | null): string {
  if (env.GITHUB_REPOSITORY) {
    const github = (env.GITHUB_SERVER_URL || "https://github.com") === "https://github.com";
    return github && REPO.test(env.GITHUB_REPOSITORY) ? env.GITHUB_REPOSITORY : "";
  }
  const origin = gitConfig?.match(/^\[remote "origin"\][^[]*?^\s*url\s*=\s*(\S+)/m)?.[1] ?? "";
  const repo =
    origin.match(
      /^(?:https:\/\/(?:[^/@]+@)?|ssh:\/\/git@|git@)github\.com[/:](.+?)(?:\.git)?\/?$/,
    )?.[1] ?? "";
  return REPO.test(repo) ? repo : "";
}

/** githubRepo for the folder `dir`. */
export function folderRepo(dir: string, env: Env = processEnv()): string {
  const fs = proc()?.getBuiltinModule?.("node:fs") as Fs | undefined;
  let config: string | null = null;
  try {
    config = fs?.readFileSync(`${dir}/.git/config`, "utf-8") ?? null;
  } catch {
    // Not a git repository of its own.
  }
  return githubRepo(env, config);
}

/** The settings file, or null if there is none. */
export function readConfigFile(dir: string): Partial<BrutalFile> | null {
  const fs = proc()?.getBuiltinModule?.("node:fs") as Fs | undefined;
  if (!fs) throw new Error(`Reading ${CONFIG_FILE} needs Node or Bun.`);
  const path = `${dir}/${CONFIG_FILE}`;
  if (!fs.existsSync(path)) return null;
  const parsed = JSON.parse(fs.readFileSync(path, "utf-8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${path} must hold a JSON object`);
  }
  return parsed as Partial<BrutalFile>;
}

/**
 * An instance's settings: the file, then BRUTAL_WORKER, BRUTAL_DOMAIN, BRUTAL_TITLE,
 * BRUTAL_ACCESS_TEAM and BRUTAL_ACCESS_AUD. With no worker named anywhere it throws unless
 * `allowDefaults` (local dev): a deploy under a default name would make a second instance.
 */
export function loadConfig(
  dir: string,
  { allowDefaults = false, env = processEnv() }: { allowDefaults?: boolean; env?: Env } = {},
): BrutalFile {
  const file = readConfigFile(dir) ?? {};
  const worker = env.BRUTAL_WORKER || file.worker || (allowDefaults ? "brutal" : "");
  if (!worker) throw new Error(`No ${CONFIG_FILE} with a worker in ${dir}.`);
  const team = env.BRUTAL_ACCESS_TEAM ?? file.access?.team;
  const aud = env.BRUTAL_ACCESS_AUD ?? file.access?.aud;
  return {
    ...file,
    worker,
    domain: env.BRUTAL_DOMAIN ?? file.domain ?? null,
    title: env.BRUTAL_TITLE ?? file.title,
    access: team || aud ? { team: team ?? "", aud: aud ?? "" } : undefined,
  };
}
