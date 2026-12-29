import {
  OAuthAuthorizationServer,
  type OAuthAuthorizationServerOptions,
  OAuthResourceServer,
} from "@cloudflare/workers-oauth-provider";
import { VERSION_HEADER } from "../settings";
import { findKey, type Key, migrated, ownedProject } from "./accounts";
import { type Bindings, createApp, type Deps, defaultDeps } from "./app";
import { overFilingLimit } from "./limits";
import { handleMcp } from "./mcp";
import { type GrantProps, MCP_PATHS, ROLES, type Role, scopesFor } from "./oauth";
import { isLoopback } from "./pages";

const HOUR = 3600;
const RESOURCE_METADATA = "/.well-known/oauth-protected-resource";

/** What the authorization server answers itself; /authorize is the app's (oauth.ts). */
const AUTH_SERVER_PATHS = new Set([
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
  "/token",
  "/register",
]);

/** RFC 6750's answer to a token that no longer works: a Bearer challenge naming the metadata. */
function invalidToken(resource: URL, why: string): Response {
  return Response.json(
    { error: "invalid_token", error_description: why },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer realm="OAuth", resource_metadata="${resource.origin}${RESOURCE_METADATA}${resource.pathname}", error="invalid_token", error_description="${why}"`,
        "Cache-Control": "no-store",
      },
    },
  );
}

/** One origin's OAuth: an authorization server and the two MCP servers it issues tokens for. */
interface Front {
  auth: OAuthAuthorizationServer<Bindings>;
  mcp: Record<Role, OAuthResourceServer<Bindings, GrantProps>>;
}

/**
 * The Worker's fetch handler: Cloudflare's OAuth library in front of the app, after Tempra's
 * (cldixon/tempra, worker/src/worker.ts). The two MCP servers are two OAuth resources on one
 * host, `/feedback/mcp` and `/review/mcp`, each taking an app's access token or one of a
 * project's keys. A token is checked against the resource it was issued for, so a connection made
 * to one server never works on the other. Everything else goes to the app, whose /authorize is
 * the consent. The origin is part of every resource's name, so one front is built per origin the
 * Worker is reached on (its domain, or workers.dev).
 */
export function createWorker(overrides: Partial<Deps> = {}) {
  const deps: Deps = { ...defaultDeps, ...overrides };
  const app = createApp(overrides);
  const fronts = new Map<string, Front>();

  const mcpServer = (
    origin: string,
    role: Role,
    auth: OAuthAuthorizationServer<Bindings>,
  ): OAuthResourceServer<Bindings, GrantProps> => {
    const resource = new URL(MCP_PATHS[role], origin);
    return new OAuthResourceServer<Bindings, GrantProps>({
      resourceMetadata: {
        resource: resource.href,
        authorization_servers: [origin],
        bearer_methods_supported: ["header"],
        resource_name: role === "review" ? "Brutal review" : "Brutal",
      },
      requiredScopes: scopesFor(role),
      // A project's keys work beside connections, for Claude Code, scripts and the SDK: either
      // kind on the feedback server, a read key alone on the review server.
      validateToken: (env) => async (wanted, token) => {
        const key = await findKey(await migrated(env.DB), token);
        if (key) {
          return role === "review" && key.kind !== "read"
            ? null
            : { props: { key }, audience: wanted };
        }
        return auth.validateToken(wanted, token, env);
      },
      handler: {
        async fetch(request, env, ctx) {
          const { props } = ctx;
          let key: Key;
          if (props.grant) {
            const g = props.grant;
            // Checked on every call: the project must still be the person's.
            const project = await ownedProject(await migrated(env.DB), g.userId, g.projectId);
            if (!project) return invalidToken(resource, "This connection's project is gone.");
            if (role === "review" && g.kind !== "read") {
              return invalidToken(resource, "This connection can't review reports.");
            }
            key = { id: `grant:${g.id}`, kind: g.kind, project_id: g.projectId };
          } else if (props.key) {
            key = props.key;
          } else {
            return new Response(null, { status: 401 });
          }
          // MCP reports carry no conversation id: only the key's (or connection's) limit applies.
          return handleMcp(request, deps.reports(env, key.project_id), key, role, () =>
            overFilingLimit(env, key),
          );
        },
      },
    });
  };

  const frontFor = (origin: string): Front => {
    let front = fronts.get(origin);
    if (!front) {
      const resource = (role: Role) => new URL(MCP_PATHS[role], origin).href;
      const options: OAuthAuthorizationServerOptions<Bindings> = {
        issuer: origin,
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        clientIdMetadataDocumentEnabled: true,
        resources: ROLES.map(resource),
        // A client that names no resource gets the server that can do less.
        defaultResource: resource("report"),
        scopesSupported: ROLES.flatMap(scopesFor),
        accessTokenTTL: HOUR,
        refreshTokenTTL: 30 * 24 * HOUR,
      };
      const auth = new OAuthAuthorizationServer<Bindings>(options);
      front = {
        auth,
        mcp: {
          report: mcpServer(origin, "report", auth),
          review: mcpServer(origin, "review", auth),
        },
      };
      fronts.set(origin, front);
    }
    return front;
  };

  const handler = {
    async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      // Only https (or a loopback host in dev) is an origin: the OAuth metadata and cookies need it.
      if (url.protocol === "http:" && !isLoopback(url.hostname)) {
        url.protocol = "https:";
        return Response.redirect(url.toString(), 308);
      }
      const front = frontFor(url.origin);
      for (const role of ROLES) {
        const path = MCP_PATHS[role];
        if (url.pathname === path || url.pathname === RESOURCE_METADATA + path) {
          return front.mcp[role].fetch(request, env, ctx);
        }
      }
      if (AUTH_SERVER_PATHS.has(url.pathname)) return front.auth.fetch(request, env, ctx);
      // The app's consent and connections list use the library's helpers. A per-request env, since
      // an isolate's env is shared by every request.
      const scoped = Object.create(env) as Bindings;
      scoped.OAUTH_PROVIDER = front.auth.getOAuthApi(env);
      return app.fetch(request, scoped, ctx);
    },
  };

  return {
    async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
      const answer = await handler.fetch(request, env, ctx);
      if (!env.VERSION?.id) return answer;
      // A copy, since a redirect's headers are immutable.
      const response = new Response(answer.body, answer);
      response.headers.set(VERSION_HEADER, env.VERSION.id);
      return response;
    },
  };
}
