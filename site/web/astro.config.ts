import { defineConfig } from "astro/config";

// A static site: every page is pre-rendered into dist/, which the brutal-site Worker serves
// (../worker.ts). No adapter, no server rendering, no scripts.
export default defineConfig({
  // The icons, at the root: /favicon.svg, /favicon.ico, /apple-touch-icon.png.
  publicDir: "../../packages/design/icons",
  trailingSlash: "never",
  // Highlighting would write inline styles, which the CSP (site/worker.ts) refuses.
  markdown: { syntaxHighlight: false },
  build: {
    format: "file",
    // One external stylesheet rather than inlined styles, so the CSP can stay style-src 'self'.
    inlineStylesheets: "never",
  },
  vite: { build: { assetsInlineLimit: 0 } },
});
