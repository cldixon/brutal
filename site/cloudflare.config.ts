import { bindings, defineConfig } from "cf/config";

/** The landing page and docs, on thatsbrutal.fyi. Static files; no data, no accounts. */
export default defineConfig({
  worker: {
    name: "brutal-site",
    compatibilityDate: "2026-10-01",
    entrypoint: "./worker.ts",
    observability: { enabled: true },
    domains: ["thatsbrutal.fyi"],
    workersDev: false,
    previewUrls: false,
    // The Worker sees every request first: it adds the security headers and picks markdown.
    assets: { runWorkerFirst: true, notFoundHandling: "404-page" },
    env: { ASSETS: bindings.assets() },
  },
});
