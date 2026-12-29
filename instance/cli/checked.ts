/**
 * `brutal deploy --check`, what the deploy workflow runs: after deploying, `brutal test` files,
 * reads and deletes a report, and if that fails twice the version that was live before is put
 * back. Only the code goes back: the database keeps what the new version did to it, which is why
 * migrations only ever add (worker/src/accounts.ts, reports.ts).
 */
import type { Deployment } from "../../worker/settings.ts";
import { cfReason } from "./cf.ts";
import { CliError, type Ctx } from "./context.ts";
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

/**
 * Runs the test; again after a while if it fails, so a passing fault doesn't undo a deploy. The
 * address was already live, so it needs little patience: people meet a broken version meanwhile.
 */
async function works(ctx: Ctx): Promise<boolean> {
  // Until every one of Cloudflare's servers runs what was just deployed, the test may meet the old.
  await ctx.sleep(10_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) {
      ctx.log("Trying the test again in 10 s");
      await ctx.sleep(10_000);
    }
    try {
      await test(ctx, [], 15_000);
      return true;
    } catch (e) {
      ctx.log(e instanceof CliError ? e.message : cfReason(e));
    }
  }
  return false;
}

/** Runs `deploy`, tests the instance, and undoes the deploy if it doesn't work. */
export async function checked(
  ctx: Ctx,
  d: Deployment,
  deploy: () => Promise<number>,
): Promise<number> {
  const before = await live(ctx, d.name);
  if (!before.length) throw new CliError(`${d.name} isn't deployed yet: run \`bun run setup\`.`);
  const code = await deploy();
  // A deploy can fail after its version went live (attaching the domain, say).
  if (code === 0 && (await works(ctx))) return 0;
  const after = await live(ctx, d.name);
  if (JSON.stringify(after) === JSON.stringify(before)) {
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
  ctx.log(
    (await works(ctx))
      ? "The version from before runs again, and works. This one was not kept."
      : "The version from before runs again, but fails the test too, so the fault may not be in the new one.",
  );
  return 1;
}
