import { bindings, defineConfig, exports as workerExports } from "cf/config";
import { LIMIT_PERIOD, REPORTS_PER_CONVERSATION, REPORTS_PER_KEY } from "./src/limits.ts";

/**
 * Brutal's Worker as `cf` config, built from an instance's settings (after Tempra's
 * worker/config.ts). An instance is one Worker in one Cloudflare account, and everything it uses
 * is named after that Worker. Two callers:
 *
 * - An owner's folder (a `brutal.config.json` and a dependency on `@brutal-ai/server`) calls
 *   `defineBrutal({ dir })` from its `cloudflare.config.ts`: settings from that file, then
 *   `BRUTAL_*` environment variables. `--mode local` is `brutal dev`.
 * - This repository's `cloudflare.config.ts`, for `bun run dev`, types and building the package.
 *
 * Imports no Worker code but the limits' numbers: cf evaluates it, and the CLI runs it under bun.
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

/** The cf `worker` for a resolved deployment. */
export function workerConfig(d: Deployment, { local, entrypoint }: BuildOptions) {
  const host = local ? undefined : d.host;
  return {
    name: d.name,
    compatibilityDate: COMPATIBILITY_DATE,
    // nodejs_compat: the MCP SDK's transport. global_fetch_strictly_public: the OAuth library
    // fetches client metadata documents only under it (as Tempra).
    compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
    entrypoint,
    observability: { enabled: true },
    domains: host ? [host] : [],
    // One origin only: workers.dev is on just when there is no domain, and never a preview URL,
    // which would be another way in to the same data.
    workersDev: !local && !d.host,
    previewUrls: false,
    // The Svelte app: anything that isn't a built file is its index.html, except the paths the
    // Worker answers.
    assets: {
      notFoundHandling: "single-page-application" as const,
      runWorkerFirst: [
        "/api/*",
        "/v1/*",
        "/healthz",
        // The owner's sign-in, behind Cloudflare Access (src/signin.ts).
        "/sign-in/access",
        // The two MCP servers, and the guess that is neither (src/worker.ts).
        "/feedback/mcp",
        "/review/mcp",
        "/mcp",
        // OAuth, for connecting apps (src/worker.ts, src/oauth.ts).
        "/authorize",
        "/token",
        "/register",
        "/.well-known/*",
      ],
    },
    exports: {
      Project: workerExports.durableObject({ storage: "sqlite" as const }),
    },
    env: {
      // The owner, sessions, projects, keys. Migrates itself (src/accounts.ts).
      DB: bindings.d1({ name: d.d1 }),
      PROJECT: bindings.durableObject({ worker: d.name, exportName: "Project" }),
      // OAuth clients and grants for connected apps. cf makes the namespace on the first deploy.
      OAUTH_KV: bindings.kv(),
      ASSETS: bindings.assets(),
      // Rate limits on filing reports (src/limits.ts, where the numbers are explained).
      REPORT_KEY_LIMITER: bindings.rateLimit({
        namespace: d.limiters.key,
        simple: { limit: REPORTS_PER_KEY, period: LIMIT_PERIOD },
      }),
      REPORT_CONVERSATION_LIMITER: bindings.rateLimit({
        namespace: d.limiters.conversation,
        simple: { limit: REPORTS_PER_CONVERSATION, period: LIMIT_PERIOD },
      }),
      ACCESS_TEAM: bindings.text(d.access?.team ?? ""),
      ACCESS_AUD: bindings.text(d.access?.aud ?? ""),
    },
  };
}

interface BuildOptions {
  /** `cf dev`, types and builds: no domain and no workers.dev. */
  local: boolean;
  /** The Worker's entry file. */
  entrypoint: string;
}

type Env = Record<string, string | undefined>;

/** Node's modules and environment, reached by hand: the Worker's types have no Node. */
const proc = () =>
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

/** An instance's `cloudflare.config.ts`, from the `brutal.config.json` in `dir`. */
export function defineInstance({ dir, entrypoint }: { dir: string; entrypoint: string }) {
  return defineConfig(({ mode }) => {
    const local = mode === "local";
    const settings = loadConfig(dir, {
      allowDefaults: local || (proc()?.argv ?? []).includes("types"),
    });
    return { worker: workerConfig(resolveDeployment(settings), { local, entrypoint }) };
  });
}
