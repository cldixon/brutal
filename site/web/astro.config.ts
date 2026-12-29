import { defineConfig } from "astro/config";

// A static site: every page is pre-rendered into dist/, which the brutal-site Worker serves
// (../worker.ts). No adapter, no server rendering; the one script is /theme.js.
export default defineConfig({
  // The icons and the theme script, at the root: /favicon.svg, /theme.js.
  publicDir: "../../packages/design/public",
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
