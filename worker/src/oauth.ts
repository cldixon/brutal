import {
  AuthorizationError,
  CimdFetchError,
  type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { html } from "hono/html";
import {
  createProject,
  type Key,
  type KeyKind,
  listProjects,
  type Project,
  SESSION_COOKIE,
  sessionUser,
  type User,
} from "./accounts";
import type { AppEnv } from "./app";
import { htmlPage } from "./pages";
import { ACCESS_PATH } from "./signin";

/**
 * Connecting an app (claude.ai's connectors, any MCP client that speaks OAuth) to one project,
 * after Tempra's (cldixon/tempra, worker/src/oauth/): the authorization server in worker.ts
 * serves discovery, /register and /token; this is the consent at /authorize, for the signed-in
 * owner. A connection reaches one project; what it may do is decided by the MCP server it asked
 * for (its `resource`): the feedback server files reports (as an ingest key), the review server
 * reads and triages them (as a read key).
 */

/**
 * The two MCP servers: "report" (the feedback server: `report_feedback` alone, for agents using
 * someone's tools) and "review" (the triage tools, for the developers' coding agents).
 */
export type Role = "report" | "review";
export const ROLES: Role[] = ["report", "review"];

/** Each server's path. Apart, so an agent given one is never told of the other. */
export const MCP_PATHS: Record<Role, string> = { report: "/feedback/mcp", review: "/review/mcp" };

/** The server an authorization asked for; the feedback server, which can do less, if unsaid. */
function roleOf(resource: string | undefined): Role {
  return resource && new URL(resource).pathname === MCP_PATHS.review ? "review" : "report";
}

/** The scopes a server's connections get. */
export function scopesFor(role: Role): string[] {
  return role === "review" ? ["brutal:triage"] : ["brutal:report"];
}

/** What an approved connection carries, checked again on every MCP call. */
export interface Grant {
  id: string;
  userId: string;
  projectId: string;
  /** What it may do: "ingest" (report feedback) or "read" (also read and triage). */
  kind: KeyKind;
}

/** What an MCP server gets with a request: a connection's grant, or one of our own keys. */
export interface GrantProps {
  grant?: Grant;
  key?: Key;
}

/** What the "Connected apps" list shows, from a grant's metadata. */
export interface GrantMetadata {
  project: string;
  access: "report" | "triage";
  client: string;
}

const TITLE = "Connect an app";

function message(title: string, text: string, status: number): Response {
  return htmlPage(TITLE, html`<h1>${title}</h1><p>${text}</p>`, { status });
}

interface Form {
  /** A project's id, or "new". */
  project: string;
  newProject: string;
}

function consentPage(opts: {
  details: ConsentDescription;
  handle: string;
  email: string;
  projects: Project[];
  form: Form;
  role: Role;
  error?: string;
}) {
  const { details, handle, email, projects, form, role, error } = opts;
  const name = details.clientName || "This app";
  const review = role === "review";
  return html`<h1>Connect ${name} to Brutal${review ? " review" : ""}</h1>
    <p>
      ${
        review
          ? html`It will <strong>read the project's reports and triage them</strong>: set their
              status, link issues, and delete reports.`
          : html`It will <strong>file feedback reports</strong> about the tools it uses. It can't
              read the project's reports.`
      }
    </p>
    <p class="muted">
      Signed in as ${email}. It will be sent back to <strong>${details.redirectHost}</strong>.
    </p>
    ${error ? html`<p class="error">${error}</p>` : ""}
    <form method="post">
      <input type="hidden" name="handle" value="${handle}" />
      <fieldset>
        <legend>Project</legend>
        ${projects.map(
          (p) =>
            html`<label><input type="radio" name="project" value="${p.id}" ${form.project === p.id ? "checked" : ""} /> ${p.name}</label>`,
        )}
        <label
          ><input type="radio" name="project" value="new" ${form.project === "new" ? "checked" : ""} />
          A new project:
          <input name="new_project" value="${form.newProject}" maxlength="80" placeholder="Project name"
        /></label>
      </fieldset>
      <p class="row">
        <button class="primary" name="decision" value="approve">Connect</button>
        <button name="decision" value="deny">Cancel</button>
      </p>
    </form>`;
}

function authError(e: unknown): Response {
  if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
  if (e instanceof AuthorizationError) {
    return message("Can't connect this app", e.description ?? "The request isn't valid.", 400);
  }
  if (e instanceof CimdFetchError) {
    return message("Can't connect this app", "This app couldn't be verified.", 400);
  }
  throw e;
}

/** The signed-in person, or the redirect to sign in that comes back here. */
async function personOr(c: Context<AppEnv>): Promise<User | Response> {
  const secret = getCookie(c, SESSION_COOKIE);
  const user = secret ? await sessionUser(c.var.db, secret) : null;
  if (user) return user;
  const self = new URL(c.req.url);
  return c.redirect(`${ACCESS_PATH}?next=${encodeURIComponent(self.pathname + self.search)}`);
}

export function registerConsentRoutes(app: Hono<AppEnv>) {
  app.get("/authorize", async (c) => {
    const user = await personOr(c);
    if (user instanceof Response) return user;
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) return message("Unavailable", "Connecting apps isn't set up here.", 503);
    try {
      const request = await oauth.parseAuthRequest(c.req.raw);
      const details = await oauth.describeConsent(request);
      const projects = await listProjects(c.var.db, user.id);
      const consent = await oauth.beginConsent(request);
      return htmlPage(
        TITLE,
        consentPage({
          details,
          handle: consent.handle,
          email: user.email,
          projects,
          form: { project: projects[0]?.id ?? "new", newProject: "" },
          role: roleOf(request.resource),
        }),
        { headers: consent.headers },
      );
    } catch (e) {
      return authError(e);
    }
  });

  app.post("/authorize", async (c) => {
    const user = await personOr(c);
    if (user instanceof Response) return user;
    const oauth = c.env.OAUTH_PROVIDER;
    if (!oauth) return message("Unavailable", "Connecting apps isn't set up here.", 503);
    const db = c.var.db;
    const body = await c.req.formData();
    const handle = String(body.get("handle") ?? "");
    try {
      if (body.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(c.req.raw, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const form: Form = {
        project: String(body.get("project") ?? ""),
        newProject: String(body.get("new_project") ?? "").trim(),
      };
      const projects = await listProjects(db, user.id);
      const problem =
        form.project === "new"
          ? form.newProject.length === 0 || form.newProject.length > 80
            ? "Name the new project (up to 80 characters)."
            : null
          : projects.some((p) => p.id === form.project)
            ? null
            : "Pick one of your projects, or name a new one.";
      // The form posts to its own URL, so the original authorization request is in the query.
      const oauthReq = await oauth.parseAuthRequest(new Request(c.req.url));
      const details = await oauth.describeConsent(oauthReq);
      const role = roleOf(oauthReq.resource);
      if (problem) {
        // The handle is still unused, so the same page can be shown again with the problem.
        return htmlPage(
          TITLE,
          consentPage({ details, handle, email: user.email, projects, form, role, error: problem }),
          { status: 400 },
        );
      }
      const scope = scopesFor(role);
      const approved = await oauth.approveConsent(c.req.raw, handle, { scope });
      const project =
        form.project === "new"
          ? await createProject(db, user.id, form.newProject)
          : (projects.find((p) => p.id === form.project) as Project);
      const grant: Grant = {
        id: crypto.randomUUID(),
        userId: user.id,
        projectId: project.id,
        kind: role === "review" ? "read" : "ingest",
      };
      const metadata: GrantMetadata = {
        project: project.id,
        access: role === "review" ? "triage" : "report",
        client: details.clientName || details.redirectHost || "An app",
      };
      const props: GrantProps = { grant };
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata,
        scope,
        props,
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    } catch (e) {
      return authError(e);
    }
  });
}
