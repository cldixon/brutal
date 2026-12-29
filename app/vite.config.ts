import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The web app, built to dist/ for the Worker's static assets. In dev, the Worker (bun run dev at
// the root, port 8787) answers the API.
export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  // Where shadcn-svelte puts its components (components.json).
  resolve: { alias: { $lib: new URL("./src/lib", import.meta.url).pathname } },
  // Fonts stay files: the CSP allows no data: fonts.
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: ["index.html", "src/consent.css"],
      output: {
        assetFileNames: ({ names }) =>
          names.includes("consent.css") ? "consent.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
  server: {
    proxy: { "/api": "http://localhost:8787", "/v1": "http://localhost:8787" },
  },
});
