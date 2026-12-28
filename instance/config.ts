import { join } from "node:path";
import { defineInstance } from "../worker/config.ts";

/**
 * The published package's `@brutal-ai/server/config`: what an owner's `cloudflare.config.ts`
 * imports. Settings come from `brutal.config.json` and `BRUTAL_*` variables; the Worker is the
 * prebuilt bundle the package ships, beside this file once packed (scripts/pack.ts).
 */
export {
  type AccessSettings,
  type BrutalFile,
  CONFIG_FILE,
  loadConfig,
} from "../worker/settings.ts";

/** The prebuilt Worker the package ships, next to the bundled config.js. */
const BUNDLED_WORKER = join(import.meta.dirname, "worker", "index.js");

export function defineBrutal({ dir }: { dir: string }) {
  return defineInstance({ dir, entrypoint: BUNDLED_WORKER });
}
