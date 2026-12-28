import { join } from "node:path";
import { defineWranglerConfig } from "wrangler/experimental-config";

// cf builds the Worker with the Wrangler bundler. The app's static files ship in assets/, beside
// this file; types are not generated in an owner's folder.
export default defineWranglerConfig({
  types: { generate: false },
  assetsDirectory: join(import.meta.dirname, "assets"),
});
