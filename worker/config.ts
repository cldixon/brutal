import { bindings, defineConfig, exports as workerExports } from "cf/config";
import {
  COMPATIBILITY_DATE,
  type Deployment,
  folderRepo,
  loadConfig,
  proc,
  resolveDeployment,
} from "./settings.ts";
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

/** The cf `worker` for a resolved deployment. */
export function workerConfig(d: Deployment, { local, entrypoint, repo = "" }: BuildOptions) {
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
      // Which version answers: sent with every response, for `deploy --check` (src/worker.ts).
      VERSION: bindings.versionMetadata(),
      ACCESS_TEAM: bindings.text(d.access?.team ?? ""),
      ACCESS_AUD: bindings.text(d.access?.aud ?? ""),
      // Where the update notice finds Dependabot's pull requests (src/updates.ts).
      GITHUB_REPO: bindings.text(repo),
    },
  };
}

interface BuildOptions {
  /** `cf dev`, types and builds: no domain and no workers.dev. */
  local: boolean;
  /** The Worker's entry file. */
  entrypoint: string;
  /** The owner's GitHub repository (`owner/name`), if the folder is in one. */
  repo?: string;
}

/** An instance's `cloudflare.config.ts`, from the `brutal.config.json` in `dir`. */
export function defineInstance({ dir, entrypoint }: { dir: string; entrypoint: string }) {
  return defineConfig(({ mode }) => {
    const local = mode === "local";
    const settings = loadConfig(dir, {
      allowDefaults: local || (proc()?.argv ?? []).includes("types"),
    });
    const repo = local ? "" : folderRepo(dir);
    return { worker: workerConfig(resolveDeployment(settings), { local, entrypoint, repo }) };
  });
}
