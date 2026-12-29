/**
 * The brutal-site Worker: serves the static build (web/dist) through ASSETS with security headers.
 * Every docs page is also markdown, at the same address with `.md`; a client that asks for
 * `text/markdown`, as coding agents do, gets that at the page's own address.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export const HEADERS: Record<string, string> = {
  // No third parties: HTML, one stylesheet, the self-hosted display font and the theme script.
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/** The deploy page's address until December 2026. Packages on npm still link to it. */
const MOVED = /^\/docs\/install(\.md|\/)?$/;

const DOCS_PAGE = /^\/docs(\/[a-z-]+)?\/?$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const moved = MOVED.exec(url.pathname);
    if (moved) {
      url.pathname = `/docs/deploy${moved[1] === ".md" ? ".md" : ""}`;
      // The body is for an agent whose client doesn't follow redirects.
      return new Response(`This page is now ${url}\n`, {
        status: 301,
        headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", Location: `${url}` },
      });
    }
    const page = DOCS_PAGE.test(url.pathname);
    if (page && request.headers.get("Accept")?.includes("text/markdown")) {
      url.pathname = `${url.pathname.replace(/\/$/, "")}.md`;
      request = new Request(url, request);
    }
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
    if (page) response.headers.append("Vary", "Accept");
    return response;
  },
};
