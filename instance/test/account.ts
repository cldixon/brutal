/** A stand-in Cloudflare account behind `cf`, and a Ctx on it: the real SQL over bun:sqlite. */
import { bunD1 } from "../../worker/test/d1.ts";
import { type Ctx, parseArgs } from "../cli/context.ts";

interface FakeWorker {
  className: string;
  d1: string;
  url?: string;
}

export class Account {
  dbs = new Map<string, { id: string; db: D1Database }>();
  workers = new Map<string, FakeWorker>();
  kv: { id: string; title: string }[] = [];
  policies: Record<string, unknown>[] = [];
  apps: Record<string, unknown>[] = [];
  idps: Record<string, unknown>[] = [{ id: "otp", type: "onetimepin" }];
  zones = [{ id: "z1", name: "example.com", status: "active" }];
  records: { type: string; content: string }[] = [];
  /** The version that is live; each deploy makes the next. */
  live = "v0";
  signedIn = true;
  /** Every cf call that changes something, as "d1 create" and the like. */
  writes: string[] = [];

  database(name: string): D1Database {
    const db = bunD1();
    this.dbs.set(name, { id: `d1-${name}`, db });
    return db;
  }

  cf = async (args: string[]): Promise<string> => JSON.stringify(await this.answer(args)) ?? "";

  private async answer(args: string[]): Promise<unknown> {
    const line = args.filter((a) => !a.startsWith("{")).join(" ");
    const is = (prefix: string) => line === prefix || line.startsWith(`${prefix} `);
    const body = () => JSON.parse(args[args.indexOf("--body") + 1] ?? "{}");
    const write = (what: string) => this.writes.push(what);
    const without = <T extends { id?: unknown }>(all: T[], id = args.at(-2)) =>
      all.filter((x) => x.id !== id);
    const add = (all: Record<string, unknown>[], extra: object, what: string) => {
      write(what);
      const made = { id: `id-${all.length}`, ...body(), ...extra };
      all.push(made);
      return made;
    };

    if (is("auth whoami")) {
      return this.signedIn
        ? { authenticated: true, email: "me@example.com", accounts: [{ id: "a1", name: "Mine" }] }
        : { authenticated: false };
    }
    if (is("zones list")) return this.zones.filter((z) => z.name === args[3]);
    if (is("dns records list")) return this.records;
    if (is("d1 list")) {
      return [...this.dbs]
        .map(([name, { id }]) => ({ name, uuid: id }))
        .filter((d) => d.name === args[3]);
    }
    if (is("d1 create")) {
      write("d1 create");
      this.database(args[3] ?? "");
      return {};
    }
    if (is("d1 query")) return this.query(args[2] ?? "", body());
    if (is("d1 delete")) {
      write("d1 delete");
      for (const [name, { id }] of this.dbs) if (id === args[2]) this.dbs.delete(name);
      return {};
    }
    if (is("workers list")) return [{ subdomain: { url: "https://other.me.workers.dev" } }];
    if (is("workers get")) {
      const w = this.workers.get(args[2] ?? "");
      if (!w) throw new Error("[10007] This Worker does not exist on your account.");
      return { subdomain: { enabled: true, url: w.url } };
    }
    if (is("workers deployments list")) {
      return { deployments: [{ versions: [{ version_id: this.live, percentage: 100 }] }] };
    }
    if (is("workers deployments create")) {
      write("deployments create");
      this.live = JSON.parse(args.at(-1) ?? "")[0].version_id;
      return {};
    }
    if (is("workers versions get")) {
      const w = this.workers.get(args.at(-1) ?? "");
      return { bindings: [{ class_name: w?.className }, { database_id: w?.d1 }] };
    }
    if (is("workers delete")) {
      write("workers delete");
      this.workers.delete(args[2] ?? "");
      return {};
    }
    if (is("kv namespaces list")) return this.kv;
    if (is("kv namespaces delete")) {
      write("kv delete");
      this.kv = without(this.kv);
      return {};
    }
    if (is("zero-trust organization get")) return { auth_domain: "me.cloudflareaccess.com" };
    if (is("zero-trust identity-providers list")) return this.idps;
    if (is("zero-trust access policies list")) return this.policies;
    if (is("zero-trust access policies create")) return add(this.policies, {}, "policy create");
    if (is("zero-trust access policies delete")) {
      write("policy delete");
      this.policies = without(this.policies);
      return {};
    }
    if (is("zero-trust access applications list")) return this.apps;
    if (is("zero-trust access applications create")) {
      return add(this.apps, { aud: "aud1" }, "app create");
    }
    if (is("zero-trust access applications delete")) {
      write("app delete");
      this.apps = without(this.apps);
      return {};
    }
    throw new Error(`The stand-in cf has no answer for: ${line}`);
  }

  /** D1's query API: one statement, or a batch of them. */
  private async query(id: string, body: { sql?: string; params?: unknown[]; batch?: [] }) {
    const db = [...this.dbs.values()].find((d) => d.id === id)?.db;
    if (!db) throw new Error("[7404] The database could not be found");
    const prepared = ({ sql = "", params = [] }: { sql?: string; params?: unknown[] }) =>
      db.prepare(sql).bind(...params);
    if (body.batch) return db.batch(body.batch.map(prepared));
    const reads = /^\s*(SELECT|WITH|PRAGMA)\b|\bRETURNING\b/i.test(body.sql ?? "");
    return [await (reads ? prepared(body).all() : prepared(body).run())];
  }
}

export interface Folder {
  ctx: Ctx;
  files: Map<string, string>;
  said: () => string;
}

/** An owner's folder on `account`. A deploy makes the Worker its settings name. */
export function folder(account: Account, settings?: object, env: Ctx["env"] = {}): Folder {
  const files = new Map<string, string>();
  const lines: string[] = [];
  const dir = "/instance";
  const path = `${dir}/brutal.config.json`;
  if (settings) files.set(path, JSON.stringify(settings));
  // loadConfig reads the disk, not ctx.readFile, so the settings also go in as BRUTAL_*.
  const vars = { ...env };
  const sync = () => {
    const s = JSON.parse(files.get(path) ?? "{}");
    if (s.worker) Object.assign(vars, { BRUTAL_WORKER: s.worker, BRUTAL_DOMAIN: s.domain ?? "" });
    if (s.access) {
      Object.assign(vars, { BRUTAL_ACCESS_TEAM: s.access.team, BRUTAL_ACCESS_AUD: s.access.aud });
    }
  };
  sync();
  const ctx: Ctx = {
    dir,
    pkgDir: "/package",
    env: vars,
    log: (line) => lines.push(line),
    cf: account.cf,
    run: async (cmd) => {
      const { worker } = JSON.parse(files.get(path) ?? "{}");
      parseArgs(cmd.slice(3), ["tag"]);
      account.writes.push("deploy");
      account.live = `v${Number(account.live.slice(1)) + 1}`;
      account.workers.set(worker, {
        className: "Project",
        d1: `d1-${worker}-accounts`,
        url: `https://${worker}.me.workers.dev`,
      });
      account.kv = [{ id: "kv1", title: `${worker}-oauth-kv` }];
      return { code: 0, output: "" };
    },
    exec: async () => ({ code: 1, output: "" }),
    ask: () => null,
    tokenApi: async () => null,
    fetch: async (url) => new Response("ok", { status: url.endsWith("/mcp") ? 401 : 200 }),
    sleep: async () => {},
    open: async () => {},
    readFile: (p) => files.get(p) ?? null,
    writeFile: (p, text) => {
      files.set(p, text);
      sync();
    },
  };
  return { ctx, files, said: () => lines.join("\n") };
}
