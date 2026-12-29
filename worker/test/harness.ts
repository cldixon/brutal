import { Database } from "bun:sqlite";
import { claimInstance, instanceOwner, migrated, newId, newSession } from "../src/accounts";
import type { Deps } from "../src/app";
import { type ProjectReports, ReportStore, type Sql } from "../src/reports";
import { createWorker } from "../src/worker";
import { bunD1 } from "./d1";
import { accessSigner } from "./jwt";
import { memoryKV } from "./kv";

/** A SQLite handle over bun:sqlite, standing in for a Durable Object's storage. */
export function bunSql(db = new Database(":memory:")): Sql {
  return {
    all: <T>(sql: string, ...params: unknown[]) => db.query(sql).all(...(params as never[])) as T[],
    run: (sql: string, ...params: unknown[]) => {
      db.query(sql).run(...(params as never[]));
    },
  };
}

export const ACCESS = { team: "acme.cloudflareaccess.com", aud: "aud1" };
export const access = await accessSigner();

/** The header Cloudflare Access adds once it has signed `email` in. */
export async function accessToken(email: string, over: Record<string, unknown> = {}) {
  const token = await access.sign({
    aud: [ACCESS.aud],
    iss: `https://${ACCESS.team}`,
    email,
    exp: Date.now() / 1000 + 300,
    ...over,
  });
  return { "cf-access-jwt-assertion": token };
}

/** The app in process: D1 over bun:sqlite, one in-memory store per project, a test Access team. */
export function harness(env: Record<string, unknown> = {}, deps: Partial<Deps> = {}) {
  const stores = new Map<string, ReportStore>();
  const worker = createWorker({
    reports(_env, projectId): ProjectReports {
      let store = stores.get(projectId);
      if (!store) {
        store = new ReportStore(bunSql());
        stores.set(projectId, store);
      }
      const s = store;
      // As Durable Object RPC does: refuse arguments it couldn't serialize, such as an object with
      // no prototype (Hono's c.req.query()).
      const rpc = <T>(arg: T): T => {
        if (arg && typeof arg === "object" && Object.getPrototypeOf(arg) !== Object.prototype) {
          throw new Error("DataCloneError: not a plain object");
        }
        return arg;
      };
      return {
        insert: async (input, keyId, requestId) =>
          s.insert(rpc(input), keyId, undefined, requestId),
        get: async (id) => s.get(id),
        list: async (filter) => s.list(rpc(filter)),
        summary: async () => s.summary(),
        update: async (id, update) => s.update(id, rpc(update)),
        delete: async (id) => s.delete(id),
        deleteUser: async (userId) => s.deleteUser(userId),
        deleteConversation: async (conversationId) => s.deleteConversation(conversationId),
        retention: async () => s.retention(),
        setRetention: async (days) => s.setRetention(days),
      };
    },
    accessKeys: async () => [access.jwk],
    // No real network in tests: a test that calls a provider passes its fake server.
    providerFetch: () => async (url) => {
      throw new Error(`No network in tests: ${url}`);
    },
    ...deps,
  });
  const bindings = {
    DB: bunD1(),
    OAUTH_KV: memoryKV(),
    ACCESS_TEAM: ACCESS.team,
    ACCESS_AUD: ACCESS.aud,
    ...env,
  };
  const ctx = {
    waitUntil() {},
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  /** The whole Worker, OAuth provider included, with Hono's app.request shape. */
  const app = {
    request: (input: string | Request, init?: RequestInit, envOverride?: unknown) =>
      worker.fetch(
        input instanceof Request ? input : new Request(input, init),
        (envOverride ?? bindings) as never,
        ctx,
      ),
  };
  const origin = "https://brutal.test";

  /** A request as the web app makes it: same origin, JSON, the session cookie if given. */
  const call = (
    path: string,
    init: {
      method?: string;
      body?: unknown;
      cookie?: string;
      headers?: Record<string, string>;
    } = {},
  ) =>
    app.request(
      `${origin}${path}`,
      {
        method: init.method ?? "GET",
        headers: {
          origin,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(init.cookie ? { cookie: init.cookie } : {}),
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      },
      bindings,
    );

  /**
   * A session cookie for `email`. The first is made the instance's owner and signs in through
   * Access; any other gets an account and a session directly, which the instance never gives out
   * today, to check that projects are scoped to their owner all the same.
   */
  async function signIn(email: string): Promise<string> {
    const db = await migrated(bindings.DB);
    const owner = (await instanceOwner(db)) ?? (await claimInstance(db, email));
    if (owner.email !== email.toLowerCase()) {
      const id = newId("usr");
      await db
        .prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)")
        .bind(id, email, "x")
        .run();
      return `__Host-brutal_session=${await newSession(db, id)}`;
    }
    const res = await call("/sign-in/access", { headers: await accessToken(email) });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new Error(`sign-in: ${res.status} ${await res.text()}`);
    return cookie;
  }

  /** As an agent or script: a key, no cookie, no origin. */
  const keyed = (key: string, path: string, init: RequestInit = {}) =>
    app.request(
      `${origin}${path}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          ...init.headers,
        },
      },
      bindings,
    );

  return { app, bindings, call, keyed, signIn, stores };
}

/**
 * A stand-in for Cloudflare's Rate Limiting binding: `limit` calls per key, with no window (a test
 * runs well inside one). Pass it in harness's env as REPORT_KEY_LIMITER or
 * REPORT_CONVERSATION_LIMITER; without one there is no limit. `seen` records each key counted.
 */
export function fakeLimiter(limit: number) {
  const counts = new Map<string, number>();
  const seen: string[] = [];
  return {
    seen,
    async limit({ key }: { key: string }) {
      seen.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}
