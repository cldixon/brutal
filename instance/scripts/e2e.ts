#!/usr/bin/env bun
/**
 * A real instance, end to end, as a new owner's coding agent meets it: pack, run the packed
 * create-brutal-ai with its answers as flags (which sets up and deploys brutal-e2e-<random> on
 * workers.dev), check it, make a project and a key, run setup again, and destroy it. It is
 * destroyed whatever fails. Needs CLOUDFLARE_API_TOKEN. Nobody signs in, so it takes no Zero
 * Trust seat.
 *
 *   bun scripts/e2e.ts [--keep]      --keep leaves the instance and its folder for a look
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error("e2e deploys a real instance: it needs CLOUDFLARE_API_TOKEN.");
  process.exit(1);
}
const root = join(import.meta.dirname, "..", "..");
const keep = process.argv.includes("--keep");
const worker = `brutal-e2e-${crypto.randomUUID().slice(0, 8)}`;
const email = "e2e@example.com";
const tmp = mkdtempSync(join(tmpdir(), "brutal-e2e-"));
const folder = join(tmp, worker);
const env = { ...process.env, CF_SEND_TELEMETRY: "false", CI: "true" };

async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
  const at = Date.now();
  const took = () => `${Math.round((Date.now() - at) / 1000)} s`;
  try {
    const result = await run();
    console.log(`PASS ${what} (${took()})`);
    return result;
  } catch (e) {
    console.log(`FAIL ${what} (${took()})`);
    throw e;
  }
}

function expect(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what);
}

/** `bun run <command>` in the instance's folder; throws with its output unless it exits 0. */
async function brutal(...args: string[]): Promise<string> {
  const r = await $`bun run --silent ${args} < /dev/null`.cwd(folder).env(env).nothrow().quiet();
  if (r.exitCode !== 0) throw new Error(`${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout.toString();
}

let made = false;
let failed = false;
try {
  const dist = join(tmp, "dist");
  const tarball = await step("pack the packages", async () => {
    await $`bun scripts/pack.ts --out ${dist}`.cwd(root).env(env).quiet();
    const [found] = [...new Bun.Glob("brutal-ai-server-*.tgz").scanSync({ cwd: dist })];
    expect(found, "pack made no @brutal-ai/server tarball");
    return join(dist, found);
  });

  made = true;
  await step("bun create brutal-ai: folder, setup and deploy", async () => {
    const r =
      await $`bun ${join(dist, "create", "index.js")} ${worker} --from ${tarball} --domain "" --email ${email} < /dev/null`
        .cwd(tmp)
        .env(env)
        .nothrow()
        .quiet();
    const out = `${r.stdout}${r.stderr}`;
    if (process.env.E2E_VERBOSE) console.log(out);
    expect(r.exitCode === 0 && out.includes("is ready"), `create-brutal-ai failed:\n${out}`);
  });

  const { url } = await step("status describes it", async () => {
    const got = JSON.parse(await brutal("status", "--json")) as Record<string, string>;
    expect(got.url && got.owner === email && got.access, `status said ${JSON.stringify(got)}`);
    expect(got.running === got.installed, `${got.running} runs, not ${got.installed}`);
    return got as { url: string };
  });

  await step("only the sign-in path is behind Cloudflare Access", async () => {
    let last = "";
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${url}/sign-in/access`, { redirect: "manual" });
      last = `${r.status} ${r.headers.get("location") ?? ""}`;
      if (r.status === 302 && last.includes(".cloudflareaccess.com/")) break;
      expect(i < 19, `/sign-in/access answered ${last}`);
      await Bun.sleep(3000);
    }
    const home = await fetch(url, { redirect: "manual" });
    expect(home.status === 200, `the web app answered ${home.status}`);
    const api = await fetch(`${url}/api/me`, { redirect: "manual" });
    expect(api.status === 401, `/api/me signed out answered ${api.status}`);
  });

  await step("brutal test files, reads and deletes a report", () => brutal("test"));

  await step("a project and a key from the command line file a report", async () => {
    const project = JSON.parse(await brutal("projects", "create", "End to end", "--json"));
    await brutal(
      "keys",
      "create",
      "--project",
      project.id,
      "--kind",
      "ingest",
      "--env-file",
      ".env",
    );
    const vars = readFileSync(join(folder, ".env"), "utf-8");
    const key = /^BRUTAL_INGEST_KEY=(\S+)$/m.exec(vars)?.[1];
    const r = await fetch(`${url}/v1/reports`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "friction", title: "e2e", summary: "Filed over HTTP." }),
    });
    expect(r.status === 201, `POST /v1/reports answered ${r.status}`);
  });

  await step("setup again changes nothing and still ends ready", async () => {
    expect((await brutal("setup")).includes("is ready"), "the second setup didn't end ready");
  });
} catch (e) {
  failed = true;
  console.error(`\n${(e as Error).message}`);
} finally {
  if (keep) {
    console.log(`Kept ${worker} and ${folder}: \`bun run destroy\` there deletes the instance.`);
  } else {
    if (made) {
      await step("destroy deletes all of it", async () => {
        // Twice: a second run finds what a first left.
        await brutal("destroy", "--yes", worker).catch(() => brutal("destroy", "--yes", worker));
        const left = await brutal("destroy", "--dry-run");
        expect(left.includes(`Nothing of ${worker} is left`), left);
      }).catch((e) => {
        failed = true;
        console.error(`${worker} may not be fully deleted; look by hand:\n${(e as Error).message}`);
      });
    }
    rmSync(tmp, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
