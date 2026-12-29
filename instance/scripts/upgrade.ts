#!/usr/bin/env bun
/**
 * An owner's upgrade, on a real instance: set up brutal-e2e-<random> with the last release on npm,
 * file a report, move the folder to this build as Dependabot does (only @brutal-ai/server changes)
 * and run what the deploy workflow runs, `brutal deploy --check`. The report must still be there.
 * Then deploy a build broken on purpose: it must fail, and the working version must run again.
 * The instance is destroyed whatever fails. Needs CLOUDFLARE_API_TOKEN.
 *
 *   bun scripts/upgrade.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { tarball } from "./create.ts";
import { destroyed, expect, inFolder, reach, step } from "./steps.ts";

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error("upgrade deploys a real instance: it needs CLOUDFLARE_API_TOKEN.");
  process.exit(1);
}
const root = join(import.meta.dirname, "..", "..");
const worker = `brutal-e2e-${crypto.randomUUID().slice(0, 8)}`;
const tmp = mkdtempSync(join(tmpdir(), "brutal-upgrade-"));
const folder = join(tmp, worker);
const env = { ...process.env, CF_SEND_TELEMETRY: "false", CI: "true" };
const brutal = inFolder(folder, env);

let made = false;
let failed = false;
try {
  const dist = join(tmp, "dist");
  await step("pack this build", () =>
    $`bun scripts/pack.ts --out ${dist}`.cwd(root).env(env).quiet(),
  );

  made = true;
  await step("set up the last release from npm", async () => {
    const dir = join(tmp, "bunx");
    mkdirSync(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true }));
    await $`bun add create-brutal-ai@latest`.cwd(dir).env(env).quiet();
    const create = join(dir, "node_modules", ".bin", "create-brutal-ai");
    const r = await $`${create} ${worker} --domain "" --email e2e@example.com < /dev/null`
      .cwd(tmp)
      .env(env)
      .nothrow()
      .quiet();
    const out = `${r.stdout}${r.stderr}`;
    expect(r.exitCode === 0 && out.includes("is ready"), `create-brutal-ai failed:\n${out}`);
  });

  const status = async () => JSON.parse(await brutal("status", "--json")) as Record<string, string>;
  const { url, running: old } = await status();
  console.log(`     ${old} runs`);

  const key = await step("file a report on it", async () => {
    const project = JSON.parse(await brutal("projects", "create", "Upgrade", "--json"));
    const args = ["--project", project.id, "--kind", "read", "--env-file", ".env"];
    await brutal("keys", "create", ...args);
    const vars = readFileSync(join(folder, ".env"), "utf-8");
    const key = /^BRUTAL_\w*KEY=(\S+)$/m.exec(vars)?.[1];
    const r = await reach(`${url}/v1/reports`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "friction", title: "kept", summary: "From before." }),
    });
    expect(r.status === 201, `POST /v1/reports answered ${r.status}`);
    return key;
  });
  const stillThere = async () => {
    const r = await reach(`${url}/v1/reports`, { headers: { authorization: `Bearer ${key}` } });
    const text = await r.text();
    expect(r.status === 200 && text.includes('"kept"'), `reports answered ${r.status} ${text}`);
  };

  await step("upgrade to this build with deploy --check", async () => {
    const path = join(folder, "package.json");
    const pkg = JSON.parse(readFileSync(path, "utf-8"));
    pkg.dependencies["@brutal-ai/server"] = tarball(dist, "brutal-ai-server");
    writeFileSync(path, JSON.stringify(pkg, null, 2));
    await $`bun install`.cwd(folder).env(env).quiet();
    await brutal("deploy", "--check");
    const now = await status();
    expect(now.running === now.installed, `${now.running} runs, not ${now.installed}`);
    console.log(`     ${now.running} runs`);
    await stillThere();
  });

  await step("a broken build fails, and the working one runs again", async () => {
    const file = join(folder, "node_modules", "@brutal-ai", "server", "worker", "index.js");
    const code = readFileSync(file, "utf-8");
    const broken = code.replace(
      "var index_default = createWorker();",
      'var index_default = { fetch: () => new Response("broken on purpose", { status: 500 }) };',
    );
    expect(broken !== code, "the bundle has no createWorker() to break");
    // A new file: bun may have linked this one to its cache.
    rmSync(file);
    writeFileSync(file, broken);
    const said = await brutal("deploy", "--check").then(
      () => "",
      (e: Error) => e.message,
    );
    expect(said.includes("runs again, and works"), `deploy --check said:\n${said || "it's fine"}`);
    await stillThere();
  });
} catch (e) {
  failed = true;
  console.error(`\n${(e as Error).message}`);
} finally {
  if (made && !(await destroyed(brutal, worker))) failed = true;
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
