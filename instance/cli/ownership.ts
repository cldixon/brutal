/**
 * Whether what an instance's names point at is this instance's (after Tempra's
 * instance/cli/ownership.ts). Everything is named after the Worker, so a Worker name already used
 * in the account would have setup overwrite, and later destroy, what belongs to something else.
 * Setup refuses such a name and destroy leaves such a resource.
 *
 * - The D1 database is an instance's when it holds the `instance` table, or no tables at all
 *   (setup makes it, then migrates it, and may have stopped in between).
 * - The Worker is this instance's when its live version binds the `Project` Durable Object class
 *   and this instance's database, by id.
 * - The domain must be held by no other Worker and, unless the Worker is already this instance's,
 *   have no DNS records a deploy would replace.
 */
import type { Deployment } from "../../worker/settings.ts";
import { cfApi } from "./access-app.ts";
import { cfReason, d1Id } from "./cf.ts";
import { type Ctx, workerInfo } from "./context.ts";
import { remoteD1 } from "./d1.ts";

export interface Ownership {
  /** "the Worker my-brutal", "the D1 database my-brutal-accounts". */
  what: string;
  exists: boolean;
  /** true: this instance's; false: not; null: could not be told (`why` says why). */
  ours: boolean | null;
  why: string;
}

export interface Found {
  d1: Ownership & { id: string | null };
  worker: Ownership & { url?: string; deployedOn?: string };
}

/** Every string and every key-value pair in a JSON value, at any depth. */
function* walk(v: unknown, key = ""): Generator<[string, string]> {
  if (typeof v === "string") yield [key, v];
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) yield* walk(x, Array.isArray(v) ? key : k);
  }
}

/** The Worker's live version with its bindings, as cf answers. */
async function liveVersion(ctx: Ctx, worker: string): Promise<unknown> {
  const { deployments } = JSON.parse(
    await ctx.cf(["workers", "deployments", "list", "--worker", worker]),
  ) as { deployments?: { versions?: { version_id: string }[] }[] };
  const live = deployments?.[0]?.versions?.[0]?.version_id ?? "latest";
  return JSON.parse(await ctx.cf(["workers", "versions", "get", live, "--worker-id", worker]));
}

/** Reads whose the instance's database and Worker are. Reads only. */
export async function ownership(ctx: Ctx, d: Deployment): Promise<Found> {
  const d1: Found["d1"] = {
    what: `the D1 database ${d.d1}`,
    exists: false,
    ours: true,
    why: "",
    id: null,
  };
  try {
    d1.id = await d1Id(d.d1, ctx.cf);
    d1.exists = d1.id !== null;
    if (d1.id) {
      const { results } = await remoteD1(cfApi(ctx.cf), d1.id)
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all<{ name: string }>();
      const tables = results.map((r) => r.name).filter((n) => !/^(sqlite_|_cf_)/i.test(n));
      if (tables.length && !tables.includes("instance")) {
        d1.ours = false;
        d1.why = "it is not a self-hosted Brutal instance's database";
      }
    }
  } catch (e) {
    Object.assign(d1, { exists: true, ours: null, why: `it could not be read (${cfReason(e)})` });
  }

  const worker: Found["worker"] = {
    what: `the Worker ${d.name}`,
    exists: false,
    ours: true,
    why: "",
  };
  try {
    const info = await workerInfo(ctx, d.name);
    if (info) {
      worker.exists = true;
      if (info.subdomain?.url) worker.url = info.subdomain.url;
      if (info.deployed_on) worker.deployedOn = info.deployed_on;
      const facts = [...walk(await liveVersion(ctx, d.name))];
      if (!facts.some(([k, v]) => k === "class_name" && v === "Project")) {
        worker.ours = false;
        worker.why = "it is not a Brutal instance";
      } else if (!d1.id || d1.ours !== true || !facts.some(([, v]) => v === d1.id)) {
        worker.ours = false;
        worker.why = `it runs Brutal, but not with this instance's database ${d.d1}`;
      }
    }
  } catch (e) {
    Object.assign(worker, {
      exists: true,
      ours: null,
      why: `it could not be read (${cfReason(e)})`,
    });
  }
  return { d1, worker };
}

export const notOurs = (found: Found): Ownership[] =>
  [found.worker, found.d1].filter((x) => x.exists && x.ours !== true);

/** Why the instance's domain is not free for it, or null. What can't be read is no gap. */
export async function domainTaken(
  ctx: Ctx,
  d: Deployment,
  zoneId: string,
  workerIsOurs: boolean,
): Promise<string | null> {
  const { host } = d;
  if (!host) return null;
  const another = "choose another domain (`bun run setup --domain <another>`)";
  const api = await ctx.tokenApi();
  if (api) {
    try {
      const held = ((await api("GET", `/workers/domains?hostname=${encodeURIComponent(host)}`)) ??
        []) as { hostname?: string; service?: string }[];
      const holder = held.find((x) => x.hostname === host)?.service;
      if (holder === d.name) return null;
      if (holder) {
        return `${host} belongs to the Worker "${holder}", and deploying ${d.name} would take it over: ${another}, or first remove it from ${holder}.`;
      }
    } catch {
      // Unknown: the DNS records may still tell.
    }
  }
  if (workerIsOurs) return null;
  try {
    const out = JSON.parse(
      await ctx.cf(["dns", "records", "list", "-z", zoneId, "--name", host]),
    ) as { type?: string; content?: string }[];
    if (Array.isArray(out) && out.length) {
      const shown = out.map((r) => `${r.type ?? "?"} ${r.content ?? ""}`.trim()).join(", ");
      return `${host} already has DNS records (${shown}), which deploying ${d.name} would replace: ${another}, or delete those records first.`;
    }
  } catch (e) {
    ctx.log(`Could not read the DNS records of ${host} (${cfReason(e)}); not checked.`);
  }
  return null;
}
