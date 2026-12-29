import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { limiterNamespaces, resolveDeployment, VERSION_HEADER } from "../../worker/settings.ts";
import { parseArgs } from "../cli/context.ts";
import { withEnv } from "../cli/data.ts";
import { main } from "../cli/main.ts";
import { tokenUrl } from "../cli/manage.ts";
import { askSettings, settingsText, workerNameFrom } from "../cli/settings.ts";
import { Account, folder } from "./account.ts";

const NAMED = { worker: "my-brutal", domain: null };
const SETUP = ["setup", "--worker", "my-brutal", "--domain", "", "--email", "Owner@Example.com"];

async function ready() {
  const account = new Account();
  const at = folder(account);
  expect(await main(SETUP, at.ctx)).toBe(0);
  return { account, ...at };
}

describe("arguments and settings", () => {
  test("flags take values, switches don't, and an unknown one is refused", () => {
    const args = parseArgs(
      ["a", "--domain", "", "--email=x@y.z", "--json", "b"],
      ["domain", "email"],
      ["json"],
    );
    expect(args.flags).toEqual({ domain: "", email: "x@y.z" });
    expect(args.rest).toEqual(["a", "b"]);
    expect(args.on.has("json")).toBe(true);
    expect(() => parseArgs(["--emial", "x"], ["email"])).toThrow("Unknown option --emial");
  });

  test("a Worker name comes from the folder, and bad answers are refused", () => {
    expect(workerNameFrom("My Brutal!")).toBe("my-brutal");
    expect(workerNameFrom("...")).toBe("my-brutal");
    expect(() => askSettings(() => null, {}, { worker: "No Caps" })).toThrow("Worker name");
    expect(() => askSettings(() => null, {}, { domain: "https://x.com" })).toThrow("hostname");
  });

  test("settings hold no email", () => {
    expect(Object.keys(JSON.parse(settingsText({ worker: "w" })))).toEqual(["worker", "domain"]);
  });

  test("instances don't share rate limits", () => {
    const a = limiterNamespaces("one");
    const b = limiterNamespaces("two");
    expect(new Set([a.key, a.conversation, b.key, b.conversation]).size).toBe(4);
    expect(resolveDeployment({ worker: "one" }).d1).toBe("one-accounts");
  });

  test("a key goes into a .env file beside what is there", () => {
    expect(withEnv("", { A: "1" })).toBe("A=1\n");
    expect(withEnv("X=0\nA=old\n", { A: "1", B: "2" })).toBe("X=0\nA=1\nB=2\n");
  });

  test("a deploy token asks for zone permission only with a domain", () => {
    expect(tokenUrl("n", "a1", undefined)).not.toContain("workers_routes");
    expect(tokenUrl("n", "a1", "z1")).toContain("workers_routes");
  });
});

describe("setup", () => {
  test("--dry-run says the plan and changes nothing", async () => {
    const account = new Account();
    const { ctx, files, said } = folder(account);
    expect(await main([...SETUP, "--dry-run"], ctx)).toBe(0);
    expect(said()).toContain("create the D1 database my-brutal-accounts");
    expect(said()).toContain("make owner@example.com the owner");
    expect(account.writes).toEqual([]);
    expect(files.size).toBe(0);
  });

  test("makes the database, the owner, Access, then deploys once", async () => {
    const { account, files, said } = await ready();
    expect(account.writes).toEqual(["d1 create", "policy create", "app create", "deploy"]);
    expect(account.apps[0]?.domain).toBe("my-brutal.me.workers.dev/sign-in/access");
    expect(account.policies[0]?.include).toEqual([{ email: { email: "owner@example.com" } }]);
    const saved = files.get("/instance/brutal.config.json") ?? "";
    expect(JSON.parse(saved).access).toEqual({ team: "me.cloudflareaccess.com", aud: "aud1" });
    expect(saved).not.toContain("@");
    expect(said()).toContain("my-brutal is ready");
  });

  test("again, it only deploys, and never changes the owner", async () => {
    const { account, ctx, said } = await ready();
    account.writes = [];
    expect(await main(["setup", "--email", "other@example.com"], ctx)).toBe(0);
    expect(account.writes).toEqual(["deploy"]);
    expect(said()).toContain("owner@example.com already owns my-brutal");
  });

  test("refuses names that belong to something else, and changes nothing", async () => {
    const account = new Account();
    await account.database("my-brutal-accounts").prepare("CREATE TABLE users (id TEXT)").run();
    account.workers.set("my-brutal", { className: "Project", d1: "elsewhere" });
    const { ctx, said } = folder(account);
    expect(await main(SETUP, ctx)).toBe(1);
    expect(said()).toContain("The D1 database my-brutal-accounts already exists");
    expect(said()).toContain("The Worker my-brutal already exists");
    expect(account.writes).toEqual([]);
  });

  test("refuses a domain off the account's zones, or with records on it", async () => {
    const account = new Account();
    const at = (host: string) => ["setup", "--worker", "w", "--domain", host, "--email", "a@b.co"];
    const away = folder(account);
    expect(await main(at("brutal.elsewhere.org"), away.ctx)).toBe(1);
    expect(away.said()).toContain("not on a zone");
    account.records = [{ type: "A", content: "192.0.2.1" }];
    const used = folder(account);
    expect(await main(at("brutal.example.com"), used.ctx)).toBe(1);
    expect(used.said()).toContain("already has DNS records (A 192.0.2.1)");
    expect(account.writes).toEqual([]);
  });

  test("without a Cloudflare session it says what a person does", async () => {
    const account = new Account();
    account.signedIn = false;
    const { ctx, said } = folder(account);
    expect(await main(SETUP, ctx)).toBe(1);
    expect(said()).toContain("bunx cf auth login");
  });
});

describe("projects and keys", () => {
  test("a project is made once; its key goes to a file and is never shown", async () => {
    const { ctx, files, said } = await ready();
    expect(await main(["projects", "create", "My", "agent"], ctx)).toBe(0);
    expect(await main(["projects", "create", "My agent"], ctx)).toBe(0);
    expect(said()).toContain("Already there: My agent");
    const create = ["keys", "create", "--project", "My agent", "--kind", "ingest"];
    expect(await main([...create, "--env-file", ".env"], ctx)).toBe(0);
    const env = files.get("/instance/.env") ?? "";
    const secret = /^BRUTAL_INGEST_KEY=(\S+)$/m.exec(env)?.[1] ?? "";
    expect(secret.length).toBeGreaterThan(20);
    expect(env).toContain("BRUTAL_URL=https://my-brutal.me.workers.dev");
    expect(said()).not.toContain(secret);
  });

  test("before setup they say to run it", async () => {
    const { ctx, said } = folder(new Account(), NAMED);
    expect(await main(["projects"], ctx)).toBe(1);
    expect(said()).toContain("isn't set up yet");
  });
});

describe("destroy", () => {
  test("needs the Worker's name", async () => {
    const { account, ctx } = await ready();
    account.writes = [];
    expect(await main(["destroy"], ctx)).toBe(1);
    expect(await main(["destroy", "--yes", "another"], ctx)).toBe(1);
    expect(account.writes).toEqual([]);
  });

  test("deletes everything the instance made, and nothing else", async () => {
    const { account, ctx, said } = await ready();
    account.policies.push({ id: "p-other", name: "other: sign-in" });
    account.apps.push({ id: "a-other", domain: "other.example.com", aud: "x" });
    account.database("other-accounts");
    expect(await main(["destroy", "--yes", "my-brutal"], ctx)).toBe(0);
    expect(account.workers.size + account.kv.length).toBe(0);
    expect(account.policies.map((p) => p.id)).toEqual(["p-other"]);
    expect(account.apps.map((a) => a.id)).toEqual(["a-other"]);
    expect([...account.dbs.keys()]).toEqual(["other-accounts"]);
    expect(await main(["destroy", "--dry-run"], ctx)).toBe(0);
    expect(said()).toContain("Nothing of my-brutal is left");
  });

  test("leaves a Worker and a database that aren't the instance's", async () => {
    const account = new Account();
    await account.database("my-brutal-accounts").prepare("CREATE TABLE users (id TEXT)").run();
    account.workers.set("my-brutal", { className: "Project", d1: "elsewhere" });
    account.kv = [{ id: "kv1", title: "my-brutal-oauth-kv" }];
    const { ctx, said } = folder(account, NAMED);
    expect(await main(["destroy", "--yes", "my-brutal"], ctx)).toBe(0);
    expect(account.writes).toEqual([]);
    expect(said()).toContain("Left alone");
  });
});

describe("deploy --check", () => {
  /**
   * An instance whose MCP servers answer properly only while `works(version)`. Which version
   * answers is up to `answering`: the live one, unless a test says otherwise. Versions in
   * `silent` don't say their id, as releases before 0.6.3 don't.
   */
  async function served(
    works: (version: string) => boolean,
    { answering, silent = [] }: { answering?: (live: string) => string; silent?: string[] } = {},
  ) {
    const at = await ready();
    const asked: string[] = [];
    at.ctx.fetch = async (url, init) => {
      const version = answering?.(at.account.live) ?? at.account.live;
      asked.push(version);
      const headers: Record<string, string> = silent.includes(version)
        ? {}
        : { [VERSION_HEADER]: version };
      const key = new Headers(init?.headers).has("authorization");
      if (!url.endsWith("/mcp")) return new Response("ok", { headers });
      if (!key) return new Response(null, { status: 401, headers });
      if (!works(version)) return new Response(null, { status: 500 });
      const content = [{ type: "text", text: 'rep_1 "deleted": 1' }];
      return Response.json({ result: { content } }, { headers });
    };
    at.account.writes = [];
    return { ...at, asked };
  }

  /** Cloudflare still running the version before for the first `n` requests after a deploy. */
  const lagging = (n: number) => {
    let left = n;
    return (live: string) => (live === "v2" && left-- > 0 ? "v1" : live);
  };

  test("a server of Cloudflare's that doesn't know the address yet is asked again", async () => {
    const at = await served(() => true);
    const { fetch } = at.ctx;
    const answers = [404, 404];
    at.ctx.fetch = async (url, init) =>
      new Headers(init?.headers).has("authorization") && answers.pop()
        ? new Response("<!DOCTYPE html>", { status: 404 })
        : fetch(url, init);
    expect(await main(["test"], at.ctx)).toBe(0);
    expect(answers).toEqual([]);
    // The instance's own 404 is an answer, not a server to try again.
    at.ctx.fetch = async (url, init) =>
      new Headers(init?.headers).has("authorization")
        ? new Response("Not found.", {
            status: 404,
            headers: { "x-content-type-options": "nosniff" },
          })
        : fetch(url, init);
    expect(await main(["test"], at.ctx)).toBe(1);
    expect(at.said()).toContain("answered 404: Not found.");
  });

  test("keeps a deploy that works", async () => {
    const at = await served(() => true);
    expect(await main(["deploy", "--check"], at.ctx)).toBe(0);
    expect(at.account.writes).toEqual(["deploy"]);
    expect(at.account.live).toBe("v2");
  });

  test("puts the version from before back when the new one fails, and fails itself", async () => {
    const at = await served((live) => live !== "v2");
    expect(await main(["deploy", "--check"], at.ctx)).toBe(1);
    expect(at.account.writes).toEqual(["deploy", "deployments create"]);
    expect(at.account.live).toBe("v1");
    expect(at.said()).toContain("runs again, and works");
  });

  test("a broken build isn't kept because the version before still answered", async () => {
    // Long enough for a whole test to pass on the version before; then from a release that
    // doesn't say its version.
    for (const silent of [[], ["v1"]]) {
      const at = await served((v) => v !== "v2", { answering: lagging(35), silent });
      expect(await main(["deploy", "--check"], at.ctx)).toBe(1);
      expect(at.account.live).toBe("v1");
      expect(at.said()).toContain("Waiting for Cloudflare");
      expect(at.said()).toContain("runs again, and works");
    }
  });

  test("a build too broken to say its version is found out at once", async () => {
    const at = await served(() => true);
    const { fetch } = at.ctx;
    at.ctx.fetch = async (url, init) =>
      at.account.live === "v2" ? new Response("broken", { status: 500 }) : fetch(url, init);
    // test() waits by the clock for the instance to answer, so its clock is moved on.
    const now = Date.now;
    let ahead = 0;
    Date.now = () => now() + ahead;
    at.ctx.sleep = async (ms) => {
      ahead += ms;
    };
    try {
      const from = Date.now();
      expect(await main(["deploy", "--check"], at.ctx)).toBe(1);
      expect(Date.now() - from).toBeLessThan(90_000);
    } finally {
      Date.now = now;
    }
    expect(at.account.live).toBe("v1");
    expect(at.said()).not.toContain("Waiting for Cloudflare");
  });

  test("a working build is kept once it is the one that answers", async () => {
    const at = await served(() => true, { answering: lagging(35), silent: ["v1"] });
    expect(await main(["deploy", "--check"], at.ctx)).toBe(0);
    expect(at.account.live).toBe("v2");
    expect(at.asked.at(-1)).toBe("v2");
  });

  test("a test that the version before answered part of doesn't count", async () => {
    // Three answers of the new version, then every other one from the old.
    let n = 0;
    const answering = (live: string) => (live === "v2" && ++n > 3 && n < 40 && n % 2 ? "v1" : live);
    const at = await served(() => true, { answering });
    expect(await main(["deploy", "--check"], at.ctx)).toBe(0);
    expect(at.said()).toContain("it doesn't count");
  });

  test("a new version that never answers is not kept", async () => {
    const at = await served(() => true, { answering: lagging(Number.POSITIVE_INFINITY) });
    expect(await main(["deploy", "--check"], at.ctx)).toBe(1);
    expect(at.account.live).toBe("v1");
  });

  test("a deploy that never went live leaves everything as it was", async () => {
    const at = await served(() => true);
    at.ctx.run = async () => ({ code: 3, output: "" });
    expect(await main(["deploy", "--check"], at.ctx)).toBe(3);
    expect(at.account.writes).toEqual([]);
  });

  test("first installs the cf and wrangler the package was tested with", async () => {
    const at = await served(() => true);
    const pkg = (path: string, json: object) => at.files.set(path, JSON.stringify(json));
    pkg("/package/package.json", {
      version: "2.0.0",
      peerDependencies: { cf: "2.0.0", wrangler: "5.0.0" },
    });
    pkg(join(at.ctx.dir, "package.json"), { dependencies: { cf: "1.0.0", wrangler: "5.0.0" } });
    pkg(join(at.ctx.dir, "node_modules/wrangler/package.json"), { version: "5.0.0" });
    const { run } = at.ctx;
    const added: string[][] = [];
    at.ctx.run = async (cmd, opts) => {
      if (cmd[0] !== "bun") return run(cmd, opts);
      added.push(cmd);
      return { code: 0, output: "" };
    };
    expect(await main(["deploy"], at.ctx)).toBe(0);
    expect(added).toEqual([["bun", "add", "--exact", "cf@2.0.0"]]);
  });

  test("leaves no test project behind", async () => {
    const at = await served(() => false);
    await main(["deploy", "--check"], at.ctx);
    const db = at.account.dbs.get("my-brutal-accounts")?.db;
    expect((await db?.prepare("SELECT 1 FROM projects").all())?.results).toEqual([]);
  });
});
