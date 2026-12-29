#!/usr/bin/env bun
/**
 * brutal: set up, deploy and look after one Brutal instance, from the folder that holds its
 * `brutal.config.json` (made by `bun create brutal-ai`). The commands are in main.ts; this file
 * connects them to the terminal, cf and the machine.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cloudflareApi } from "./access-app.ts";
import { cf, setCfDir } from "./cf.ts";
import type { Ctx } from "./context.ts";
import { main } from "./main.ts";

const dir = process.cwd();
setCfDir(dir);
process.env.CF_SEND_TELEMETRY ??= "false";

const ctx: Ctx = {
  dir,
  // Bundled, this file is cli.js at the package's root.
  pkgDir: import.meta.dirname,
  env: process.env,
  log: (line) => console.log(line),
  cf,
  async run(cmd, opts = {}) {
    const p = Bun.spawn(cmd, {
      cwd: dir,
      env: process.env,
      // Quiet, nothing can be seen to answer: a prompt gets no terminal and fails instead.
      stdin: opts.quiet ? "ignore" : "inherit",
      stdout: "pipe",
      stderr: "pipe",
    });
    let output = "";
    const tee = async (from: ReadableStream<Uint8Array>, to: NodeJS.WriteStream) => {
      const decoder = new TextDecoder();
      for await (const chunk of from) {
        if (!opts.quiet) to.write(chunk);
        output += decoder.decode(chunk, { stream: true });
      }
    };
    await Promise.all([tee(p.stdout, process.stdout), tee(p.stderr, process.stderr)]);
    return { code: await p.exited, output };
  },
  ask(question, opts = {}) {
    if (!process.stdin.isTTY) return null;
    if (!opts.secret) return prompt(question);
    // Hidden while typed: the terminal stops echoing until the answer is in.
    spawnSync("stty", ["-echo"], { stdio: "inherit" });
    try {
      return prompt(question);
    } finally {
      spawnSync("stty", ["echo"], { stdio: "inherit" });
      console.log();
    }
  },
  async exec(cmd, opts = {}) {
    try {
      const p = Bun.spawn(cmd, {
        cwd: dir,
        env: process.env,
        stdin: opts.input === undefined ? "ignore" : new Blob([opts.input]),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err] = await Promise.all([
        new Response(p.stdout).text(),
        new Response(p.stderr).text(),
      ]);
      return { code: await p.exited, output: `${out}${err}` };
    } catch {
      // Not installed.
      return { code: 127, output: "" };
    }
  },
  async tokenApi() {
    // cf has no command for some calls (the workers.dev subdomain); an API token reaches them.
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const account = token ? await accountId() : null;
    return token && account ? cloudflareApi(account, token) : null;
  },
  // A Worker that never answers must not hold up a command, least of all `deploy --check`.
  fetch: (input, init) => fetch(input, { signal: AbortSignal.timeout(30_000), ...init }),
  sleep: (ms) => Bun.sleep(ms),
  async open(url) {
    if (!process.stdout.isTTY || process.env.CI) return;
    const opener =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32"
          ? "explorer"
          : "xdg-open";
    try {
      Bun.spawn([opener, url], { stdio: ["ignore", "ignore", "ignore"] });
    } catch {
      // No browser here: the URL is printed.
    }
  },
  writeFile: (path, text) => {
    writeFileSync(path, text);
  },
  readFile: (path) => {
    try {
      return readFileSync(path, "utf-8");
    } catch {
      return null;
    }
  },
};

/** CLOUDFLARE_ACCOUNT_ID, else the one account cf's session reaches, else null. */
async function accountId(): Promise<string | null> {
  const set = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (set) return set;
  try {
    const who = JSON.parse(await cf(["auth", "whoami"])) as { accounts?: { id: string }[] };
    const accounts = who.accounts ?? [];
    return accounts.length === 1 ? (accounts[0]?.id ?? null) : null;
  } catch {
    return null;
  }
}

process.exit(await main(process.argv.slice(2), ctx));
