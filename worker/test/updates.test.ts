import { describe, expect, test } from "bun:test";
import { version } from "../package.json";
import { githubRepo } from "../settings";
import { checkUpdate, newer } from "../src/updates";
import { harness } from "./harness";

const npm =
  (latest: unknown, status = 200) =>
  async (url: string) => {
    expect(url).toBe("https://registry.npmjs.org/@brutal-ai/server/latest");
    return Response.json({ version: latest }, { status });
  };

describe("the update notice", () => {
  test("compares releases by number, and never offers a pre-release", () => {
    expect(newer("0.10.0", "0.9.9")).toBe(true);
    expect(newer("1.0.0", "0.9.9")).toBe(true);
    expect(newer("0.5.0", "0.5.0")).toBe(false);
    expect(newer("0.4.9", "0.5.0")).toBe(false);
    expect(newer("0.6.0-beta.1", "0.5.0")).toBe(false);
  });

  test("links the release notes and Dependabot's pull requests", async () => {
    const u = await checkUpdate(npm("0.6.0"), "acme/brutal", "0.5.0");
    expect(u).toMatchObject({ version: "0.5.0", latest: "0.6.0", available: true });
    expect(u.notes).toBe("https://github.com/cldixon/brutal/releases/tag/v0.6.0");
    const url = new URL(u.pull_requests ?? "");
    expect(url.origin + url.pathname).toBe("https://github.com/acme/brutal/pulls");
    expect(url.searchParams.get("q")).toContain("author:app/dependabot");
    expect((await checkUpdate(npm("0.6.0"), "", "0.5.0")).pull_requests).toBeNull();
  });

  test("says nothing when npm fails or answers nonsense", async () => {
    for (const fetch of [npm("9.0.0", 500), npm("<b>9</b>"), npm(undefined)]) {
      expect(await checkUpdate(fetch, "", "0.5.0")).toMatchObject({
        latest: null,
        available: false,
        notes: null,
      });
    }
  });

  test("only the owner may ask", async () => {
    const h = harness({ GITHUB_REPO: "acme/brutal" }, { providerFetch: () => npm("999.0.0") });
    const cookie = await h.signIn("owner@example.com");
    expect((await h.call("/api/update")).status).toBe(401);
    expect(await (await h.call("/api/update", { cookie })).json()).toMatchObject({
      version,
      latest: "999.0.0",
      available: true,
    });
  });
});

test("the owner's repository comes from Actions, else the folder's origin", () => {
  const config = (url: string) =>
    `[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/no/no.git\n[remote "origin"]\n\turl = ${url}\n\tfetch = x\n[branch "main"]\n`;
  expect(githubRepo({ GITHUB_REPOSITORY: "acme/one" }, null)).toBe("acme/one");
  for (const url of [
    "https://github.com/acme/my.brutal.git",
    "https://user:token@github.com/acme/my.brutal",
    "git@github.com:acme/my.brutal.git",
    "ssh://git@github.com/acme/my.brutal.git",
  ]) {
    expect(githubRepo({}, config(url))).toBe("acme/my.brutal");
  }
  expect(githubRepo({}, config("https://gitlab.com/acme/brutal.git"))).toBe("");
  expect(githubRepo({}, config("https://evil.example/github.com/acme/brutal"))).toBe("");
  expect(
    githubRepo({ GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://ghe.acme.com" }, null),
  ).toBe("");
  expect(githubRepo({}, null)).toBe("");
});
