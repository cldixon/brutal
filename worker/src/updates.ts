import { version } from "../package.json";
import type { Fetch } from "./app";

/**
 * Whether a newer Brutal is out, for the notice in Settings. The instance only says so: it holds no
 * key that could deploy. Updating is merging the pull request Dependabot opens in the owner's
 * repository, or `bun run update` in the folder.
 */
export interface Update {
  version: string;
  /** The newest release, or null when npm couldn't be asked. */
  latest: string | null;
  available: boolean;
  /** What changed in the newest release. */
  notes: string | null;
  /** Dependabot's open pull requests for Brutal in the owner's repository, if it is on GitHub. */
  pull_requests: string | null;
}

const PACKAGE = "@brutal-ai/server";
const DAY = 86_400;
const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/;

/** Whether release `a` is newer than `b`. A pre-release, or anything unreadable, never is. */
export function newer(a: string, b: string): boolean {
  const x = RELEASE.exec(a);
  const y = RELEASE.exec(b);
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d) return d > 0;
  }
  return false;
}

/** npm's latest version, asked at most once a day (Cloudflare caches the answer), or null. */
async function latestRelease(fetch: Fetch): Promise<string | null> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${PACKAGE}/latest`, {
      signal: AbortSignal.timeout(5000),
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": DAY, "300-599": 0 } },
    } as RequestInit);
    if (!res.ok) return null;
    const { version: latest } = (await res.json()) as { version?: unknown };
    return typeof latest === "string" && RELEASE.test(latest) ? latest : null;
  } catch {
    return null;
  }
}

/** The search needs no token, so it works for a private repository too: the owner is signed in. */
function pullRequests(repo: string | undefined): string | null {
  if (!repo) return null;
  const q = `is:pr is:open author:app/dependabot in:title "${PACKAGE}"`;
  return `https://github.com/${repo}/pulls?${new URLSearchParams({ q })}`;
}

export async function checkUpdate(
  fetch: Fetch,
  repo: string | undefined,
  running = version,
): Promise<Update> {
  const latest = await latestRelease(fetch);
  return {
    version: running,
    latest,
    available: latest !== null && newer(latest, running),
    notes: latest && `https://github.com/cldixon/brutal/releases/tag/v${latest}`,
    pull_requests: pullRequests(repo),
  };
}
