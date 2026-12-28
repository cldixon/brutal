import type { Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { ACCESS_HEADER, type AccessApp, accessLogoutUrl, verifyAccessToken } from "./access";
import {
  claimInstance,
  instanceOwner,
  migrated,
  newSession,
  SESSION_COOKIE,
  SESSION_DAYS,
  sessionUser,
  type User,
} from "./accounts";
import type { AppEnv, Bindings, Deps } from "./app";
import { fromThisSite, htmlPage, isLoopback } from "./pages";

/**
 * The owner's sign-in, after Tempra's (cldixon/tempra, worker/src/access-signin.ts). Cloudflare
 * Access covers one path of the instance, ACCESS_PATH, with a policy that lets only the owner's
 * email through, and proves who they are there; Brutal keeps its own session everywhere else, so
 * nothing else (the API, MCP, OAuth, the app's files) is behind Access. Here Access has already
 * signed the person in and passed the request on with its token: the Worker checks the token
 * (access.ts) and starts a session if the email is the owner's.
 *
 * Local dev: with DEV_SIGNIN=1 on a loopback host there is no Access, so the path offers a button
 * that signs in as a local owner instead.
 */
export const ACCESS_PATH = "/sign-in/access";

const LOCAL_OWNER = "owner@localhost";

type C = Context<AppEnv>;

export function accessApp(env: Bindings): AccessApp {
  return { team: env.ACCESS_TEAM ?? "", aud: env.ACCESS_AUD ?? "" };
}

/** Where to go after signing in: a path on this site only, else the app's home. */
export function safeNext(next: string | undefined, origin: string): string {
  if (!next?.startsWith("/")) return "/";
  try {
    const url = new URL(next, origin);
    return url.origin === origin ? url.pathname + url.search : "/";
  } catch {
    return "/";
  }
}

const isDev = (c: C) => c.env.DEV_SIGNIN === "1" && isLoopback(new URL(c.req.url).hostname);

const message = (title: string, text: string, status: number, again?: string) =>
  htmlPage(
    title,
    html`<h1>${title}</h1>
      <p>${text}</p>
      ${again ? html`<p><a href="${again}">Use another email</a></p>` : ""}`,
    { status },
  );

async function start(c: C, user: User, next: string): Promise<Response> {
  setCookie(c, SESSION_COOKIE, await newSession(c.var.db, user.id), {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 86_400,
  });
  c.header("Cache-Control", "no-store");
  return c.redirect(next, 303);
}

export function registerSignIn(app: Hono<AppEnv>, deps: Pick<Deps, "accessKeys">) {
  app.get(ACCESS_PATH, async (c) => {
    const next = safeNext(c.req.query("next"), new URL(c.req.url).origin);
    const secret = getCookie(c, SESSION_COOKIE);
    if (secret && (await sessionUser(c.var.db, secret))) return c.redirect(next);
    if (isDev(c)) {
      return htmlPage(
        "Sign in",
        html`<h1>Sign in</h1>
          <p>Local dev: Cloudflare Access isn't in front of this path.</p>
          <form method="post" action="${ACCESS_PATH}">
            <input type="hidden" name="next" value="${next}" />
            <button class="primary">Continue as the local owner</button>
          </form>`,
      );
    }
    const access = accessApp(c.env);
    const owner = await instanceOwner(await migrated(c.env.DB));
    if (!access.team || !access.aud || !owner) {
      return message(
        "Sign-in isn't set up",
        "Run `bun run setup` in this instance's folder: it sets the owner and Cloudflare Access.",
        503,
      );
    }
    const verdict = await verifyAccessToken(
      c.req.header(ACCESS_HEADER) ?? null,
      access,
      deps.accessKeys,
    );
    if (!verdict.ok) {
      console.error(JSON.stringify({ access_refused: verdict.why }));
      return message(
        "Couldn't sign you in",
        "Cloudflare Access didn't confirm who you are. Try again.",
        403,
        accessLogoutUrl(access.team),
      );
    }
    if (verdict.email !== owner.email) {
      return message(
        "This isn't your instance",
        `${verdict.email} doesn't own this Brutal instance, and only its owner can sign in.`,
        403,
        accessLogoutUrl(access.team),
      );
    }
    return start(c, owner, next);
  });

  // Local dev's button; anywhere else a POST here is a 404.
  app.post(ACCESS_PATH, async (c) => {
    if (!isDev(c)) return c.notFound();
    if (!fromThisSite(c.req.raw)) return message("Refused", "Sign in from this site.", 403);
    const form = await c.req.formData();
    const next = safeNext(String(form.get("next") ?? ""), new URL(c.req.url).origin);
    return start(c, await claimInstance(c.var.db, LOCAL_OWNER), next);
  });
}
