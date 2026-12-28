import { defineConfig } from "cf/config";
import { workerConfig } from "./config.ts";
import { resolveDeployment } from "./settings.ts";

/**
 * This repository's own config, for `cf dev`, `cf workers types` and building the package
 * (scripts/pack.ts). It is never deployed: an instance deploys from its owner's folder, whose
 * config is `@brutal-ai/server/config` (instance/config.ts).
 */
export default defineConfig({
  worker: workerConfig(resolveDeployment({ worker: "brutal-dev" }), {
    local: true,
    entrypoint: "./src/index.ts",
  }),
});
