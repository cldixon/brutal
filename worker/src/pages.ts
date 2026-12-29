import { html } from "hono/html";

/**
 * The few pages the Worker renders itself (sign-in's messages, the OAuth consent), with no script
 * and the app's minimal stylesheet (app/src/consent.css, built to /consent.css), and the request
 * checks they share.
 */

const HEADERS: Record<string, string> = {
  // Approving a connection redirects to the app's own address, which the form's action must allow.
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

export function htmlPage(
  title: string,
  body: unknown,
  { status = 200, headers }: { status?: number; headers?: Headers } = {},
): Response {
  const h = new Headers(headers);
  for (const [k, v] of Object.entries(HEADERS)) h.set(k, v);
  h.set("Content-Type", "text/html; charset=utf-8");
  const doc = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title} · Brutal</title>
        <link rel="icon" href="/favicon.ico" sizes="48x48" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/consent.css" />
      </head>
      <body>
        <main>
          <p class="brand brutal-wordmark">Brutal</p>
          ${body}
        </main>
      </body>
    </html>`;
  return new Response(doc.toString(), { status, headers: h });
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const isLoopback = (hostname: string) => LOOPBACK.has(hostname);

/**
 * Whether a state-changing request came from this site's own pages (CSRF defence beside
 * SameSite=Lax cookies; Tempra's fromThisSite): Origin, else Sec-Fetch-Site.
 */
export function fromThisSite(req: Request): boolean {
  const origin = req.headers.get("Origin");
  if (origin && origin !== "null") return origin === new URL(req.url).origin;
  return req.headers.get("Sec-Fetch-Site") === "same-origin";
}
