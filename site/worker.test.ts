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
  await get("/docs/install", "text/markdown, */*");
  await get("/docs", "text/markdown");
  await get("/docs/install");
  await get("/", "text/markdown");
  expect(asked).toEqual(["/docs/install.md", "/docs.md", "/docs/install", "/"]);
});

test("every answer has the security headers, and docs vary by Accept", async () => {
  const r = await get("/docs/install");
  expect(r.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(r.headers.get("Vary")).toBe("Accept");
});
