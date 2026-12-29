import { expect, test } from "bun:test";
import worker from "./worker.ts";

const asked: string[] = [];
const env = {
  ASSETS: {
    fetch: async (r: Request) => {
      asked.push(new URL(r.url).pathname);
      return new Response("page");
    },
  },
};
const get = (path: string, accept = "text/html") =>
  worker.fetch(new Request(`https://site.test${path}`, { headers: { Accept: accept } }), env);

test("a docs page is markdown for a client that asks for it", async () => {
  asked.length = 0;
  await get("/docs/deploy", "text/markdown, */*");
  await get("/docs", "text/markdown");
  await get("/docs/deploy");
  await get("/", "text/markdown");
  expect(asked).toEqual(["/docs/deploy.md", "/docs.md", "/docs/deploy", "/"]);
});

test("every answer has the security headers, and docs vary by Accept", async () => {
  const r = await get("/docs/deploy");
  expect(r.headers.get("Content-Security-Policy")).toContain(
    "default-src 'none'; script-src 'self'",
  );
  expect(r.headers.get("Vary")).toBe("Accept");
});

test("a page's markdown is plain text in a browser, and markdown for anything else", async () => {
  const type = async (accept: string) => {
    const r = await get("/docs/deploy.md", accept);
    expect(r.headers.get("Vary")).toBe("Accept");
    return r.headers.get("Content-Type");
  };
  expect(await type("text/html,application/xhtml+xml,*/*;q=0.8")).toBe("text/plain; charset=utf-8");
  expect(await type("*/*")).toBe("text/markdown; charset=utf-8");
  expect(await type("text/markdown, text/html, */*")).toBe("text/markdown; charset=utf-8");
});

test("the deploy page's old address, which published packages link to, redirects", async () => {
  for (const [from, to] of [
    ["/docs/install", "/docs/deploy"],
    ["/docs/install/", "/docs/deploy"],
    ["/docs/install.md", "/docs/deploy.md"],
  ] as const) {
    const r = await get(from, "text/markdown");
    expect(r.status).toBe(301);
    expect(r.headers.get("Location")).toBe(`https://site.test${to}`);
    expect(await r.text()).toContain(to);
  }
});
