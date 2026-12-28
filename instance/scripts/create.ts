import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

/** The one tarball in `dist` whose name starts with `prefix`. */
export function tarball(dist: string, prefix: string): string {
  const [found] = [...new Bun.Glob(`${prefix}-*.tgz`).scanSync({ cwd: dist })];
  if (!found) throw new Error(`pack made no ${prefix} tarball`);
  return join(dist, found);
}

/**
 * Installs the packed create-brutal-ai on its own, as `bun create` does, and returns its command.
 * Run straight from dist it would find modules that an owner doesn't have.
 */
export async function installCreate(
  dist: string,
  tmp: string,
  env: Record<string, string | undefined>,
): Promise<string> {
  const dir = join(tmp, "bunx");
  mkdirSync(dir);
  const dependencies = { "create-brutal-ai": tarball(dist, "create-brutal-ai") };
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, dependencies }));
  await $`bun install`.cwd(dir).env(env).quiet();
  return join(dir, "node_modules", ".bin", "create-brutal-ai");
}
