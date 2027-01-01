import {
  Context as ReportContext,
  ReportInput,
  ReportUpdate,
  TOOL_NOT_RECORDED,
  toolAck,
  toolDefinition,
} from "@brutal-ai/schema";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { version } from "../package.json";
import { accessLogoutUrl, fetchedKeys, type KeySource } from "./access";
import {
  bearer,
  createKey,
  createProject,
  endSession,
  findKey,
  type Key,
  listKeys,
  listProjects,
  migrated,
  ownedProject,
  type Project,
  revokeKey,
  SESSION_COOKIE,
  sessionUser,
  type User,
} from "./accounts";
import { registerIntegrationRoutes } from "./integrations";
import { type LimiterBindings, overFilingLimit } from "./limits";
import { type GrantMetadata, MCP_PATHS, registerConsentRoutes } from "./oauth";
import { openApi } from "./openapi";
import { fromThisSite } from "./pages";
import { type ProjectStub, projectReports } from "./project-client";
import { type ProjectReports, RETENTION_DAYS, validRetention } from "./reports";
import { accessApp, registerSignIn } from "./signin";
import { checkUpdate } from "./updates";

export interface Bindings extends LimiterBindings {
  /** Accounts: the owner, sessions, projects, keys (src/accounts.ts). */
  DB: D1Database;
  /** One Durable Object per project, holding its reports (src/project.ts). */
  PROJECT?: DurableObjectNamespace;
  /** The Svelte app's static files (app/dist). */
  ASSETS?: Fetcher;
  /**
   * The Cloudflare Access application the owner signs in through (src/signin.ts): its team domain
   * and audience tag. Not secrets; "" until `brutal setup` has made it.
   */
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  /** The owner's GitHub repository (`owner/name`), or "" (src/updates.ts). */
  GITHUB_REPO?: string;
  /** This version of the Worker, as Cloudflare names it (worker.ts). */
  VERSION?: { id: string };
  /** Local dev: sign in without Access, on loopback hosts only. */
  DEV_SIGNIN?: string;
  /** OAuth clients and grants (worker.ts, oauth.ts). */
  OAUTH_KV?: KVNamespace;
  /** Put here by the OAuth provider for the consent page and the connected apps list. */
  OAUTH_PROVIDER?: OAuthHelpers;
  /**
   * Issues from reports (src/integrations.ts; docs/integrations.md), all secrets: the key that
   * seals people's tokens (base64 of 32 bytes), the GitHub App's client id, secret and slug, and
   * the Linear app's client id and secret. A provider without its own is shown as unavailable.
   */
  INTEGRATIONS_KEY?: string;
  GITHUB_APP_CLIENT_ID?: string;
  GITHUB_APP_CLIENT_SECRET?: string;
  GITHUB_APP_SLUG?: string;
  LINEAR_CLIENT_ID?: string;
  LINEAR_CLIENT_SECRET?: string;
}

/** fetch, as the integrations call GitHub and Linear with it. */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Deps {
  /** A project's reports: its Durable Object in production, an in-memory store in tests. */
  reports(env: Bindings, projectId: string): ProjectReports;
  /** The Access team's signing keys: fetched in production, a test key in tests. */
  accessKeys: KeySource;
  /** Calls GitHub, Linear (src/integrations.ts) and npm (src/updates.ts): fetch in production, fake servers in tests. */
  providerFetch(env: Bindings): Fetch;
}

export const defaultDeps: Deps = {
  reports(env, projectId) {
    const { PROJECT } = env;
    if (!PROJECT) throw new Error("The PROJECT binding is missing.");
    return projectReports(
      () => PROJECT.get(PROJECT.idFromName(projectId)) as unknown as ProjectStub,
    );
  },
  accessKeys: fetchedKeys(),
  providerFetch: () => (input, init) => fetch(input, init),
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: D1Database; key: Key; reports: ProjectReports; user: User; project: Project };
};
type Env = AppEnv;
type C = Context<Env>;

const problem = (error: string, status: number, extra: object = {}) =>
  Response.json({ error, ...extra }, { status });

/** Deletes the report in the path from the project already in context. */
async function deleteOne(c: C) {
  const deleted = await c.var.reports.delete(c.req.param("id") ?? "");
  return deleted ? c.json({ deleted: 1 }) : problem("Not found.", 404);
}

/** Deletes every report of `?conversation_id=` or `?user_id=` from the project in context. */
async function deleteMany(c: C) {
  const { conversation_id, user_id } = c.req.query();
  if (!conversation_id === !user_id) {
    return problem("Pass conversation_id or user_id (one of them) to delete its reports.", 400);
  }
  return c.json({
    deleted: conversation_id
      ? await c.var.reports.deleteConversation(conversation_id)
      : await c.var.reports.deleteUser(user_id ?? ""),
  });
}

/** Fields of a report's body that aren't in the schema, so aren't stored: "foo", "context.bar". */
function unknownFields(body: Record<string, unknown>): string[] {
  const extra = (value: unknown, shape: object, prefix = "") =>
    Object.keys((value ?? {}) as object)
      .filter((k) => !Object.hasOwn(shape, k))
      .map((k) => prefix + k);
  return [
    ...extra(body, ReportInput.shape),
    ...extra(body.context, ReportContext.shape, "context."),
  ].slice(0, 20);
}

/** The header a sender puts its own id for a filing in; the same one again stores nothing new. */
const REQUEST_ID = "Idempotency-Key";
const REQUEST_ID_MAX = 200;

export function createApp(overrides: Partial<Deps> = {}) {
  const deps: Deps = { ...defaultDeps, ...overrides };
  const app = new Hono<Env>();

  app.use(async (c, next) => {
    c.set("db", await migrated(c.env.DB));
    await next();
    c.res.headers.set("X-Content-Type-Options", "nosniff");
  });

  app.get("/healthz", (c) => c.text("ok"));

  // Public: the canonical tool definition and prompt, so any language can define the tool.
  app.get("/v1/schema/tool", (c) => c.json(toolDefinition()));

  // Public: the whole /v1 API, described for client generators and coding agents.
  app.get("/v1/openapi.json", (c) => c.json(openApi(new URL(c.req.url).origin)));

  // --- Agents and scripts: a project's key --------------------------------------------------

  /** Requires a key of one of the given kinds; a read key may do everything. */
  const keyed = (...kinds: Key["kind"][]) =>
    createMiddleware<Env>(async (c, next) => {
      const secret = bearer(c.req.header("authorization"));
      const key = secret ? await findKey(c.var.db, secret) : null;
      if (!key) return problem("A valid key is required (Authorization: Bearer <key>).", 401);
      if (!kinds.includes(key.kind)) return problem(`This needs a ${kinds.join(" or ")} key.`, 403);
      c.set("key", key);
      c.set("reports", deps.reports(c.env, key.project_id));
      await next();
    });

  // For a sender to test its address and key. The kind only: an ingest key can't read anything.
  app.get("/v1/key", keyed("ingest", "read"), (c) => c.json({ kind: c.var.key.kind }));

  app.post("/v1/reports", keyed("ingest", "read"), async (c) => {
    const requestId = c.req.header(REQUEST_ID)?.trim() || null;
    if (requestId && requestId.length > REQUEST_ID_MAX) {
      return problem(`${REQUEST_ID} is at most ${REQUEST_ID_MAX} characters.`, 400, {
        message: TOOL_NOT_RECORDED,
      });
    }
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = ReportInput.safeParse(body);
    if (!parsed.success) {
      return problem("Invalid report.", 400, {
        issues: parsed.error.issues,
        message: TOOL_NOT_RECORDED,
      });
    }
    const over = await overFilingLimit(c.env, c.var.key, parsed.data.context);
    if (over) {
      const res = problem(`Too many reports from this ${over.limit}; nothing was stored.`, 429, {
        limit: over.limit,
        message: TOOL_NOT_RECORDED,
      });
      res.headers.set("Retry-After", String(over.retryAfter));
      return res;
    }
    const report = await c.var.reports.insert(parsed.data, c.var.key.id, requestId);
    const ignored = unknownFields(body as Record<string, unknown>);
    // `message` is the line to give the agent, so a sender needs no wording of its own.
    return c.json(
      { id: report.id, message: toolAck(report.id), ...(ignored.length ? { ignored } : {}) },
      201,
    );
  });

  // Durable Object RPC can't carry Hono's query object (it has no prototype): copy it.
  app.get("/v1/reports", keyed("read"), async (c) =>
    c.json(await c.var.reports.list({ ...c.req.query() })),
  );

  app.get("/v1/reports/:id", keyed("read"), async (c) => {
    const report = await c.var.reports.get(c.req.param("id"));
    return report ? c.json(report) : problem("Not found.", 404);
  });

  app.patch("/v1/reports/:id", keyed("read"), async (c) => {
    const parsed = ReportUpdate.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return problem("Invalid update.", 400, { issues: parsed.error.issues });
    const report = await c.var.reports.update(c.req.param("id"), parsed.data);
    return report ? c.json(report) : problem("Not found.", 404);
  });

  // Deletion (#18): one report, or every report of one conversation or user (their deletion request).
  app.delete("/v1/reports/:id", keyed("read"), (c) => deleteOne(c));
  app.delete("/v1/reports", keyed("read"), (c) => deleteMany(c));

  // --- People: the web app's API, with a session cookie --------------------------------------

  // Every state-changing call must come from this site's own pages.
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !fromThisSite(c.req.raw)) {
      return problem("Requests that change something must come from this site.", 403);
    }
    await next();
  });

  app.post("/api/sign-out", async (c) => {
    const secret = getCookie(c, SESSION_COOKIE);
    if (secret) await endSession(c.var.db, secret);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    // Access keeps its own short session: the page goes to its logout too, or the next sign-in
    // would let the same person straight back in.
    const { team } = accessApp(c.env);
    return c.json({ ok: true, logout: team ? accessLogoutUrl(team) : null });
  });

  /** Requires a signed-in person. */
  const session = createMiddleware<Env>(async (c, next) => {
    const secret = getCookie(c, SESSION_COOKIE);
    const user = secret ? await sessionUser(c.var.db, secret) : null;
    if (!user) return problem("Sign in first.", 401);
    c.set("user", user);
    await next();
  });

  /** Requires the signed-in person to own the project in the path; a stranger gets 404. */
  const owned = createMiddleware<Env>(async (c, next) => {
    const project = await ownedProject(c.var.db, c.var.user.id, c.req.param("project") ?? "");
    if (!project) return problem("Not found.", 404);
    c.set("project", project);
    c.set("reports", deps.reports(c.env, project.id));
    await next();
  });

  app.get("/api/me", session, (c) => c.json({ email: c.var.user.email, version }));

  app.get("/api/update", session, async (c) =>
    c.json(await checkUpdate(deps.providerFetch(c.env), c.env.GITHUB_REPO)),
  );

  // Each with a summary of its reports, for the projects table; null if its object can't answer.
  app.get("/api/projects", session, async (c) => {
    const projects = await listProjects(c.var.db, c.var.user.id);
    const summaries = await Promise.allSettled(
      projects.map(async (p) => deps.reports(c.env, p.id).summary()),
    );
    return c.json({
      projects: projects.map((p, i) => {
        const s = summaries[i];
        return { ...p, reports: s?.status === "fulfilled" ? s.value : null };
      }),
    });
  });

  const NewProject = z.object({ name: z.string().trim().min(1).max(80) });
  app.post("/api/projects", session, async (c) => {
    const parsed = NewProject.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return problem("A project needs a name (up to 80 characters).", 400);
    return c.json(await createProject(c.var.db, c.var.user.id, parsed.data.name), 201);
  });

  app.get("/api/projects/:project", session, owned, async (c) =>
    c.json({ project: c.var.project, keys: await listKeys(c.var.db, c.var.project.id) }),
  );

  const NewKey = z.object({
    kind: z.enum(["ingest", "read"]),
    name: z.string().trim().min(1).max(80),
  });
  app.post("/api/projects/:project/keys", session, owned, async (c) => {
    const parsed = NewKey.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return problem("A key needs a kind (ingest or read) and a name.", 400);
    const made = await createKey(c.var.db, c.var.project.id, parsed.data.kind, parsed.data.name);
    return c.json(made, 201);
  });

  app.delete("/api/projects/:project/keys/:key", session, owned, async (c) => {
    const done = await revokeKey(c.var.db, c.var.project.id, c.req.param("key"));
    return done ? c.json({ ok: true }) : problem("Not found.", 404);
  });

  app.get("/api/projects/:project/reports", session, owned, async (c) =>
    c.json(await c.var.reports.list({ ...c.req.query() })),
  );

  app.get("/api/projects/:project/reports/:id", session, owned, async (c) => {
    const report = await c.var.reports.get(c.req.param("id"));
    return report ? c.json(report) : problem("Not found.", 404);
  });

  app.patch("/api/projects/:project/reports/:id", session, owned, async (c) => {
    const parsed = ReportUpdate.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return problem("Invalid update.", 400, { issues: parsed.error.issues });
    const report = await c.var.reports.update(c.req.param("id"), parsed.data);
    return report ? c.json(report) : problem("Not found.", 404);
  });

  app.delete("/api/projects/:project/reports/:id", session, owned, (c) => deleteOne(c));
  app.delete("/api/projects/:project/reports", session, owned, (c) => deleteMany(c));

  // How long the project keeps reports: null for until deleted, else days (pruned daily).
  app.get("/api/projects/:project/retention", session, owned, async (c) =>
    c.json({ days: await c.var.reports.retention() }),
  );

  app.put("/api/projects/:project/retention", session, owned, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { days?: unknown } | null;
    const days = body?.days;
    if (!body || !("days" in body) || !validRetention(days)) {
      return problem(
        `Retention is null (keep reports) or a whole number of days, ${RETENTION_DAYS.min} to ${RETENTION_DAYS.max}.`,
        400,
      );
    }
    return c.json({ days: await c.var.reports.setRetention(days) });
  });

  // Apps connected to a project over OAuth (claude.ai's connectors and the like), and revoking them.
  app.get("/api/projects/:project/connections", session, owned, async (c) => {
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) return c.json({ connections: [] });
    const { items } = await oauth.listUserGrants(c.var.user.id);
    const connections = items
      .filter((g) => (g.metadata as GrantMetadata | null)?.project === c.var.project.id)
      .map((g) => {
        const m = g.metadata as GrantMetadata;
        return {
          id: g.id,
          client: m.client,
          access: m.access,
          created_at: new Date(g.createdAt * 1000).toISOString(),
        };
      });
    return c.json({ connections });
  });

  app.delete("/api/projects/:project/connections/:grant", session, owned, async (c) => {
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) return problem("Not found.", 404);
    const { items } = await oauth.listUserGrants(c.var.user.id);
    const grant = items.find(
      (g) =>
        g.id === c.req.param("grant") &&
        (g.metadata as GrantMetadata | null)?.project === c.var.project.id,
    );
    if (!grant) return problem("Not found.", 404);
    await oauth.revokeGrant(grant.id, c.var.user.id);
    return c.json({ ok: true });
  });

  registerIntegrationRoutes(app, deps, { session, owned });

  app.all("/api/*", () => problem("Not found.", 404));

  // The owner's sign-in, behind Cloudflare Access (signin.ts).
  registerSignIn(app, deps);

  // Connecting an app over OAuth: the consent at /authorize (oauth.ts).
  registerConsentRoutes(app);

  // The guess an agent makes first, answered with the two it could mean.
  app.all("/mcp", () =>
    problem(
      `Brutal has two MCP servers: ${MCP_PATHS.report} (agents file feedback) and ${MCP_PATHS.review} (you read and triage it).`,
      404,
    ),
  );

  // Everything else is the web app (static assets, which answer before the Worker in
  // production; this covers local tools that send every request here).
  // A copy, since an assets response's headers are immutable and every response gets nosniff.
  app.all("*", async (c) => {
    if (!c.env.ASSETS) return c.notFound();
    const res = await c.env.ASSETS.fetch(c.req.raw);
    return new Response(res.body, res);
  });

  return app;
}
