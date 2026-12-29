import { expect, test } from "bun:test";
import { VERSION_HEADER } from "../settings";
import { harness } from "./harness";

test("every answer names the Worker version that gave it, for `deploy --check`", async () => {
  const { app } = harness({ VERSION: { id: "v-1" } });
  const said = async (url: string, method = "GET") => {
    const r = await app.request(url, { method });
    return [r.status, r.headers.get(VERSION_HEADER)];
  };
  expect(await said("https://brutal.test/healthz")).toEqual([200, "v-1"]);
  expect(await said("https://brutal.test/feedback/mcp", "POST")).toEqual([401, "v-1"]);
  expect(await said("https://brutal.test/review/mcp", "POST")).toEqual([401, "v-1"]);
  expect(await said("http://brutal.test/healthz")).toEqual([308, "v-1"]);
});

test("without a version there is no header", async () => {
  const { app } = harness();
  const r = await app.request("https://brutal.test/healthz");
  expect(r.headers.has(VERSION_HEADER)).toBe(false);
});
