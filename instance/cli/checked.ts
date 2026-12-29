/**
 * `brutal deploy --check`, what the deploy workflow runs: once the new version answers, `brutal
 * test` files, reads and deletes a report on it, and if that fails twice, or the new version never
 * answers, the version that was live before is put back. Only the code goes back: the database keeps what the new version did to it, which is why
 * migrations only ever add (worker/src/accounts.ts, reports.ts).
 */
import { type Deployment, VERSION_HEADER } from "../../worker/settings.ts";
import { cfReason } from "./cf.ts";
import { CliError, type Ctx, instanceUrl } from "./context.ts";
import { test } from "./data.ts";

/** One Worker version's share of the traffic. */
interface Share {
  version_id: string;
  percentage: number;
}

/** What is live: the newest deployment's versions. */
async function live(ctx: Ctx, worker: string): Promise<Share[]> {
  const { deployments } = JSON.parse(
    await ctx.cf(["workers", "deployments", "list", "--worker", worker]),
  ) as { deployments?: { versions?: Share[] }[] };
  return (deployments?.[0]?.versions ?? []).map(({ version_id, percentage }) => ({
    version_id,
    percentage,
  }));
}

/** How often to look for the new version: every 3 s, so for about two minutes. */
const LOOKS = 40;

/** What answers at `url`: the status, and the version if it says one (releases before 0.6.3 don't). */
async function look(ctx: Ctx, url: string): Promise<{ status: number; version: string | null }> {
  try {
    // A new connection each time, to reach other servers.
    const r = await ctx.fetch(`${url}/healthz`, { headers: { connection: "close" } });
    return { status: r.status, version: r.headers.get(VERSION_HEADER) };
  } catch {
    return { status: 0, version: null };
  }
}
type Look = Awaited<ReturnType<typeof look>>;

/**
 * Waits until `version` answers three times in a row, or something answers that is neither it nor
 * what answered `before` the deploy: a new version too broken to say its id, which the test is to
 * find out at once.
 */
async function arrived(ctx: Ctx, url: string, version: string, before: Look): Promise<void> {
  let inRow = 0;
  for (let i = 0; i < LOOKS && inRow < 3; i++) {
    const now = await look(ctx, url);
    if (now.version === version) inRow++;
    else if (now.status !== before.status || now.version !== before.version) return;
    else inRow = 0;
    if (i === 0 && !inRow) ctx.log("Waiting for Cloudflare to run the new version everywhere");
    await ctx.sleep(inRow ? 500 : 3000);
  }
}

/**
 * Runs the test until it passes with every answer from a version that `counts`, or has failed
 * `failures` times. Cloudflare's servers don't all change version at once, so an answer may come
 * from the version before: a test that met one proves nothing either way and is run again.
 */
async function works(
  ctx: Ctx,
  counts: (version: string | null) => boolean,
  failures: number,
): Promise<boolean> {
  let failed = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) {
      ctx.log("Trying the test again in 10 s");
      await ctx.sleep(10_000);
    }
    let other = false;
    const watched: Ctx = {
      ...ctx,
      fetch: async (url, init) => {
        const r = await ctx.fetch(url, init);
        // A 404 or a 5xx may be Cloudflare's own page, or a version too broken to say its id.
        const said = r.status !== 404 && r.status < 500;
        if (said && !counts(r.headers.get(VERSION_HEADER))) other = true;
        return r;
      },
    };
    try {
      await test(watched, [], 15_000);
      if (!other) return true;
      ctx.log("Another version still answered some of that, so it doesn't count.");
    } catch (e) {
      ctx.log(e instanceof CliError ? e.message : cfReason(e));
      if (!other && ++failed === failures) return false;
    }
  }
  return false;
}

/** What is live after a deploy, asked again while Cloudflare still lists what was live before. */
async function liveAfter(ctx: Ctx, worker: string, before: Share[]): Promise<Share[]> {
  for (let i = 0; ; i++) {
    const after = await live(ctx, worker);
    if (!same(after, before) || i === 5) return after;
    await ctx.sleep(2000);
  }
}
const same = (a: Share[], b: Share[]) => JSON.stringify(a) === JSON.stringify(b);

/** Runs `deploy`, tests the instance, and undoes the deploy if it doesn't work. */
export async function checked(
  ctx: Ctx,
  d: Deployment,
  deploy: () => Promise<number>,
): Promise<number> {
  const before = await live(ctx, d.name);
  if (!before.length) throw new CliError(`${d.name} isn't deployed yet: run \`bun run setup\`.`);
  const url = (await instanceUrl(ctx, d)) ?? "";
  const looked = await look(ctx, url);
  const code = await deploy();
  // A deploy can fail after its version went live (attaching the domain, say).
  const after = await liveAfter(ctx, d.name, before);
  const made = after[0]?.version_id ?? "";
  if (code === 0 && !same(after, before)) {
    await arrived(ctx, url, made, looked);
    if (await works(ctx, (version) => version === made, 2)) return 0;
  }
  if (same(after, before)) {
    ctx.log("Nothing new went live: the version from before still runs.");
    return code || 1;
  }
  ctx.log("Putting back the version that ran before");
  try {
    await ctx.cf([
      "workers",
      "deployments",
      "create",
      "--worker",
      d.name,
      "--strategy",
      "percentage",
      "--versions",
      JSON.stringify(before),
    ]);
  } catch (e) {
    throw new CliError(
      `Cloudflare refused to put it back (${cfReason(e)}). The new version is live and failed its test: fix it, or install the earlier one with \`bun run update <version>\`.`,
    );
  }
  // The one put back may be from before versions said their id, so only the failed one is ruled out.
  // It answers for a while yet, so its failures aren't held against the other too soon.
  await ctx.sleep(10_000);
  ctx.log(
    (await works(ctx, (version) => version !== made, 6))
      ? "The version from before runs again, and works. This one was not kept."
      : "The version from before runs again, but fails the test too, so the fault may not be in the new one.",
  );
  return 1;
}
