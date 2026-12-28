/**
 * Asking for an instance's settings and writing `brutal.config.json`, shared by `brutal setup` and
 * `bun create brutal-ai`, which bundles this file.
 */
import {
  type BrutalFile,
  CONFIG_FILE,
  domainProblem,
  workerNameProblem,
} from "../../worker/settings.ts";

export { CONFIG_FILE };

/** Asks one question; null when there is no terminal, which takes the default as "" does. */
export type Ask = (question: string) => string | null;

/** Answers given up front as flags: those are not asked. A domain of "" means workers.dev. */
export interface Given {
  worker?: string;
  domain?: string;
}

/** A Worker name made from a folder's name. */
export function workerNameFrom(folder: string): string {
  const name = folder
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return name || "my-brutal";
}

/** The settings from what was given, else asked for, else `current`. Throws on a bad answer. */
export function askSettings(ask: Ask, current: Partial<BrutalFile>, given: Given): BrutalFile {
  const answer = (question: string, fallback: string) => ask(question)?.trim() || fallback;
  const name = current.worker ?? "my-brutal";
  const worker = (
    given.worker ?? answer(`Worker name (also names its database) [${name}]:`, name)
  ).trim();
  const domain = (
    given.domain ??
    answer(
      `Domain, on a zone in your Cloudflare account; blank for workers.dev [${current.domain ?? ""}]:`,
      current.domain ?? "",
    )
  )
    .trim()
    .toLowerCase();
  const problem = workerNameProblem(worker) ?? domainProblem(domain);
  if (problem) throw new Error(problem);
  return { ...current, worker, domain: domain || null, title: current.title ?? "Brutal" };
}

/** The settings file's text, its keys in a fixed order. */
export function settingsText({ worker, domain, title, access, ...rest }: BrutalFile): string {
  return `${JSON.stringify({ worker, domain: domain ?? null, title, access, ...rest }, null, 2)}\n`;
}
