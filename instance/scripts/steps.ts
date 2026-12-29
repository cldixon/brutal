/** What e2e.ts and upgrade.ts share: named steps, and an instance's folder to run commands in. */
import { $ } from "bun";

export async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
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

export function expect(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what);
}

export type Brutal = (...args: string[]) => Promise<string>;

/** `bun run <command>` in an instance's folder; throws with its output unless it exits 0. */
export function inFolder(folder: string, env: Record<string, string | undefined>): Brutal {
  return async (...args) => {
    const r = await $`bun run --silent ${args} < /dev/null`.cwd(folder).env(env).nothrow().quiet();
    if (r.exitCode !== 0) throw new Error(`${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
    return r.stdout.toString();
  };
}

/** Destroys the instance; false, and says so, if anything of it may be left. */
export async function destroyed(brutal: Brutal, worker: string): Promise<boolean> {
  try {
    await step("destroy deletes all of it", async () => {
      // Twice: a second run finds what a first left.
      await brutal("destroy", "--yes", worker).catch(() => brutal("destroy", "--yes", worker));
      const left = await brutal("destroy", "--dry-run");
      expect(left.includes(`Nothing of ${worker} is left`), left);
    });
    return true;
  } catch (e) {
    console.error(`${worker} may not be fully deleted; look by hand:\n${(e as Error).message}`);
    return false;
  }
}

/** fetch, again while one of Cloudflare's servers doesn't know the new address yet (data.ts). */
export async function reach(url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, init);
    const unknown = r.status === 404 && (await r.clone().text()).includes("error code: 1042");
    if (!unknown || attempt === 5) return r;
    await Bun.sleep(2000);
  }
}
