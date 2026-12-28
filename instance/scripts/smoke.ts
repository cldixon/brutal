#!/usr/bin/env bun
/**
 * The packed packages as an owner meets them, without an account: pack, run the packed
 * create-brutal-ai to make a folder that installs @brutal-ai/server from its tarball, then
 * `bun run deploy --dry-run` there. Cloudflare's variables are taken out of the environment first,
 * so nothing can reach an account.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

const root = join(import.meta.dirname, "..", "..");
const tmp = mkdtempSync(join(tmpdir(), "brutal-smoke-"));
const env = Object.fromEntries(
  Object.entries({ ...process.env, CF_SEND_TELEMETRY: "false" }).filter(
    ([name]) => !name.startsWith("CLOUDFLARE_"),
  ),
);
try {
  const dist = join(tmp, "dist");
  await $`bun scripts/pack.ts --out ${dist}`.cwd(root).env(env);
  const [tarball] = [...new Bun.Glob("brutal-ai-server-*.tgz").scanSync({ cwd: dist })];
  if (!tarball) throw new Error("pack made no @brutal-ai/server tarball");
  await $`bun ${join(dist, "create", "index.js")} my-brutal --from ${join(dist, tarball)} --no-setup < /dev/null`
    .cwd(tmp)
    .env(env);
  const out = await $`bun run deploy --dry-run 2>&1`.cwd(join(tmp, "my-brutal")).env(env).text();
  for (const want of ["my-brutal-accounts", "--dry-run: exiting now"]) {
    if (!out.includes(want)) throw new Error(`The dry run didn't say ${want}:\n${out}`);
  }
  console.log("The packed instance builds and validates.");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
