import { describe, expect, test } from "bun:test";
import { version } from "../package.json";
import { claimInstance, instanceOwner, migrated } from "../src/accounts";
import { safeNext } from "../src/signin";
import { ACCESS, accessToken, harness } from "./harness";
import { accessSigner } from "./jwt";

const OWNER = "owner@example.com";

async function owned(env: Record<string, unknown> = {}) {
  const h = harness(env);
  await claimInstance(await migrated(h.bindings.DB), OWNER);
  const at = (path: string, headers: Record<string, string> = {}) => h.call(path, { headers });
  return { h, at };
}

describe("signing in through Cloudflare Access", () => {
  test("the owner gets a session and goes on to where they were headed", async () => {
    const { h, at } = await owned();
    const res = await at(
      "/sign-in/access?next=%2Fprojects%2Fprj_1%3Fkind%3Dbug",
      await accessToken("Owner@Example.com"),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/projects/prj_1?kind=bug");
    const set = res.headers.get("set-cookie") ?? "";
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(set).toContain(flag);
    const cookie = set.split(";")[0] ?? "";
    expect(await (await h.call("/api/me", { cookie })).json()).toEqual({ email: OWNER, version });

    const out = await h.call("/api/sign-out", { method: "POST", cookie });
    expect(((await out.json()) as { logout: string }).logout).toBe(
      `https://${ACCESS.team}/cdn-cgi/access/logout`,
    );
    expect((await h.call("/api/me", { cookie })).status).toBe(401);
  });

  test("anyone else Access let through is refused, with no session or account", async () => {
    const { h, at } = await owned();
    const res = await at("/sign-in/access", await accessToken("friend@example.com"));
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
    const users = await h.bindings.DB.prepare("SELECT email FROM users").all<{ email: string }>();
    expect(users.results.map((u) => u.email)).toEqual([OWNER]);
  });

  test("no token, or one that isn't this application's, is refused", async () => {
    const { at } = await owned();
    const stranger = await accessSigner();
    const forged = await stranger.sign({
      aud: [ACCESS.aud],
      iss: `https://${ACCESS.team}`,
      email: OWNER,
      exp: Date.now() / 1000 + 300,
    });
    for (const headers of [
      {},
      { "cf-access-jwt-assertion": "nonsense" },
      { "cf-access-jwt-assertion": forged },
      await accessToken(OWNER, { aud: ["another-app"] }),
      await accessToken(OWNER, { iss: "https://other.cloudflareaccess.com" }),
      await accessToken(OWNER, { exp: Date.now() / 1000 - 1 }),
    ]) {
      const res = await at("/sign-in/access", headers as Record<string, string>);
      expect(res.status).toBe(403);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  test("before setup has set the owner and Access, it says to run setup", async () => {
    const unowned = harness();
    const noOwner = await unowned.call("/sign-in/access", { headers: await accessToken(OWNER) });
    expect(noOwner.status).toBe(503);
    const { at } = await owned({ ACCESS_TEAM: "", ACCESS_AUD: "" });
    const noAccess = await at("/sign-in/access", await accessToken(OWNER));
    expect(noAccess.status).toBe(503);
    expect(await noAccess.text()).toContain("bun run setup");
  });

  test("local dev signs in without Access, on a loopback host only", async () => {
    const h = harness({ DEV_SIGNIN: "1", ACCESS_TEAM: "", ACCESS_AUD: "" });
    const post = (origin: string, from = origin) =>
      h.app.request(`${origin}/sign-in/access`, {
        method: "POST",
        headers: { origin: from },
        body: new URLSearchParams({ next: "/projects" }),
      });
    const local = "http://localhost:8787";
    expect(await (await h.app.request(`${local}/sign-in/access`)).text()).toContain("local owner");
    const res = await post(local);
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toContain("__Host-brutal_session=");
    expect((await post(local, "https://evil.example")).status).toBe(403);
    expect((await post("https://brutal.test")).status).toBe(404);
  });

  test("only a path on this site is followed after signing in", () => {
    const o = "https://brutal.test";
    expect(safeNext("/authorize?a=1", o)).toBe("/authorize?a=1");
    for (const bad of [undefined, "", "https://evil.example", "//evil.example", "/\\evil.example"])
      expect(safeNext(bad, o)).toBe("/");
  });
});

describe("the owner", () => {
  test("is set once: a second claim changes nothing and says whose it is", async () => {
    const db = await migrated(harness().bindings.DB);
    expect(await instanceOwner(db)).toBeNull();
    expect((await claimInstance(db, " Owner@Example.com ")).email).toBe(OWNER);
    expect((await claimInstance(db, "other@example.com")).email).toBe(OWNER);
  });
});

test("state-changing calls from elsewhere are refused", async () => {
  const h = harness();
  const cookie = await h.signIn(OWNER);
  const res = await h.call("/api/projects", {
    method: "POST",
    body: { name: "x" },
    cookie,
    headers: { origin: "https://evil.example" },
  });
  expect(res.status).toBe(403);
});
