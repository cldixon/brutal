/**
 * Runs `cf` (the Cloudflare CLI) in an owner's folder, and finds or makes resources by name. After
 * Tempra's worker/scripts/cf-run.ts.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retryDelayMs, transientCfError } from "./cf-retry.ts";

let cfDir = process.cwd();

/** A way to run cf: `cf` itself, or a stand-in in tests. */
export type Run = (args: string[], opts?: CfOptions) => Promise<string>;

/** The folder cf runs in (where its config is) unless a call says otherwise: the working directory by default. */
export function setCfDir(dir: string): void {
  cfDir = dir;
}

export interface CfOptions {
  cwd?: string;
  /**
   * Per attempt; a call that times out, or fails with a transient API error, is retried twice.
   * Default 120 s.
   */
  timeoutMs?: number;
}

/** Whether `text` is a complete JSON document (cf prints its result as one at the end). */
function completeJson(text: string): boolean {
  if (!text.trim()) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `cf <args>`, resolving to stdout (JSON for most commands); rejects with cf's output on
 * failure. cf (beta) sometimes finishes its work and prints its result, then never exits: a
 * confirmation prompt it already answered keeps it alive (seen on `d1 migrations apply`, and
 * now and then on `d1 raw`). So once stdout holds a complete JSON result and cf has been quiet
 * for a moment, the result counts and the process is stopped. A call that still hangs times out
 * and is retried, and so is one that fails with a transient error from Cloudflare's API (a
 * timeout, a reset connection, a 5xx, a 429); every call made through this helper must be safe to
 * repeat.
 */
export async function cf(args: string[], opts: CfOptions = {}): Promise<string> {
  const full = ["bunx", "cf", ...args];
  const timeout = opts.timeoutMs ?? 120_000;
  const attempts = 3;
  for (let attempt = 1; ; attempt++) {
    const dir = mkdtempSync(join(tmpdir(), "brutal-cf-"));
    const outFile = join(dir, "out");
    const errFile = join(dir, "err");
    try {
      // Its own process group: cf runs under bunx as a child process, which a kill of bunx alone
      // leaves running.
      const p = Bun.spawn(full, {
        detached: true,
        cwd: opts.cwd ?? cfDir,
        env: { ...process.env, CF_SEND_TELEMETRY: "false", CI: "1" },
        stdin: "ignore",
        stdout: Bun.file(outFile),
        stderr: Bun.file(errFile),
      });
      let exited = false;
      p.exited.then(() => {
        exited = true;
      });
      const started = Date.now();
      let lastOut = "";
      let quietSince = Date.now();
      let lingered = false;
      while (!exited) {
        await Bun.sleep(250);
        if (exited) break;
        const out = readFileSync(outFile, "utf8");
        if (out !== lastOut) {
          lastOut = out;
          quietSince = Date.now();
        } else if (completeJson(out) && Date.now() - quietSince > 1500) {
          lingered = true;
          break;
        }
        if (Date.now() - started > timeout) break;
      }
      // The whole group, whether cf exited or not: what it started must not outlive the call.
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        // The group is already gone.
      }
      await p.exited;
      const out = readFileSync(outFile, "utf8");
      const err = readFileSync(errFile, "utf8");
      // A command that wants confirmation prints "Aborted." without --force and still exits 0.
      if (/^Aborted\.\s*$/m.test(`${out}\n${err}`)) {
        throw new Error(
          `cf ${args.join(" ")} asked for confirmation (pass --force):\n${err}${out}`,
        );
      }
      if (lingered || p.exitCode === 0) return out;
      const timedOut = !lingered && p.signalCode !== null;
      if (timedOut && attempt < attempts) {
        console.error(
          `cf ${args.slice(0, 3).join(" ")} timed out; retrying (${attempt}/${attempts - 1})`,
        );
        continue;
      }
      if (!timedOut && attempt < attempts && transientCfError(`${err}\n${out}`)) {
        const wait = retryDelayMs(attempt);
        console.error(
          `cf ${args.slice(0, 3).join(" ")} failed with a transient error; retrying in ${wait / 1000} s (${attempt}/${attempts - 1})`,
        );
        await Bun.sleep(wait);
        continue;
      }
      const why = timedOut ? "timed out" : `exited ${p.exitCode}`;
      throw new Error(`cf ${args.join(" ")} ${why}:\n${err}${out}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** cf's own reason for a failure (an API error such as "[10000] Authentication error"). */
export function cfReason(e: unknown): string {
  // The first line of cf's output only names the command; the API's error is a later one.
  const lines = String((e as Error)?.message ?? e)
    .split("\n")
    .map((l) => l.replace(/^[│┌└\s]+/, "").trim());
  return lines.find((l) => /\[\d+\]/.test(l)) ?? lines.find(Boolean) ?? "unknown error";
}

/** A D1 database's id by its name, or null. */
export async function d1Id(name: string, run: Run = cf): Promise<string | null> {
  const list = JSON.parse(await run(["d1", "list", "--name", name])) as {
    uuid: string;
    name: string;
  }[];
  return list.find((d) => d.name === name)?.uuid ?? null;
}

/** A D1 database's id by name, creating the database when there is none. */
export async function findOrCreateD1(name: string, run: Run = cf): Promise<string> {
  const found = await d1Id(name, run);
  if (found) return found;
  console.log(`Creating D1 ${name}`);
  await run(["d1", "create", "--name", name]);
  const made = await d1Id(name, run);
  if (!made) throw new Error(`Created D1 ${name}, but cannot find it.`);
  return made;
}
