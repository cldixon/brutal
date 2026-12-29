/**
 * Draws the docs' picture of the web app (site/web/src/shots): the real app over the real Worker,
 * run in process with made-up projects and reports, a window with the
 * projects and, over it, the reports of one. Light and dark, each for a wide
 * page and a phone. Run it again when the app's look changes:
 *
 *   bun run --cwd app build && bun scripts/app-shot.ts
 *
 * It needs Chromium (CHROMIUM, or `chromium` on the PATH). `--serve` only serves the pages, to look at.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ReportInput, Status } from "../packages/schema/src/index";

Bun.plugin({
  name: "cloudflare-workers",
  setup(build) {
    build.module("cloudflare:workers", () => ({
      loader: "object",
      exports: { DurableObject: class {}, WorkerEntrypoint: class {} },
    }));
  },
});
const { harness } = await import("../worker/test/harness");

const ROOT = join(import.meta.dir, "..");
const APP = join(ROOT, "app/dist");
const OUT = join(ROOT, "site/web/src/shots");

const HOUR = 60;
const DAY = 24 * HOUR;

type Kind = ReportInput["kind"];
type Impact = ReportInput["impact"];
/** Minutes ago, title, tool, kind, impact, status. */
type Filed = [number, string, string, Kind, Impact, Status];

const REPORTS: Filed[] = [
  [4, "Date filter rejects 2026-Q4", "search_invoices", "friction", "worked_around", "new"],
  [38, "Can't refund a single line", "create_refund", "missing_capability", "blocked", "new"],
  [2 * HOUR, "Totals have no currency", "get_invoice", "confusing_output", "minor", "new"],
  [5 * HOUR, "Export took 48 seconds", "export_ledger", "latency", "minor", "triaged"],
  [9 * HOUR, "Second page repeats the first", "list_customers", "bug", "worked_around", "linked"],
  [DAY, "404 for archived customer", "get_customer", "bug", "blocked", "linked"],
  [
    2 * DAY,
    "Error omits the bad field",
    "create_invoice",
    "confusing_output",
    "worked_around",
    "fixed",
  ],
  [
    3 * DAY,
    "Can't search by PO number",
    "search_invoices",
    "missing_capability",
    "worked_around",
    "verified",
  ],
  [4 * DAY, "Tax rate rounds to zero", "create_invoice", "bug", "blocked", "verified"],
  [6 * DAY, "Webhook list is unordered", "list_webhooks", "friction", "minor", "wont_fix"],
];

/** Name, days old, reports, how many are new, minutes since the last. Billing's are REPORTS first. */
const PROJECTS: [string, number, number, number, number][] = [
  ["Billing MCP server", 38, 128, 3, 4],
  ["Docs search", 52, 64, 5, 22],
  ["Support agent", 66, 212, 0, 3 * HOUR],
  ["Deploy tools", 81, 37, 1, 7 * HOUR],
  ["Calendar connector", 94, 19, 0, 2 * DAY],
];

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000 - 5_000).toISOString();

const instance = harness();
const cookie = await instance.signIn("you@example.com");

let billing = "";
for (const [name, days, total, fresh, last] of PROJECTS) {
  const made = await instance.call("/api/projects", { method: "POST", body: { name }, cookie });
  const project = (await made.json()) as { id: string };
  billing ||= project.id;
  await instance.bindings.DB.prepare("UPDATE projects SET created_at = ? WHERE id = ?")
    .bind(ago(days * DAY), project.id)
    .run();
  // Asking for its reports makes the project's store.
  await instance.call(`/api/projects/${project.id}/reports`, { cookie });
  const store = instance.stores.get(project.id);
  if (!store) throw new Error(`${name} has no store`);
  const shown = project.id === billing ? REPORTS : [];
  const older = Array.from({ length: total - shown.length }, (_, i): Filed => {
    const status = shown.length === 0 && i < fresh ? "new" : "fixed";
    return [
      (shown.at(-1)?.[0] ?? last) + i * 6 * HOUR,
      "Earlier report",
      "tool",
      "other",
      "minor",
      status,
    ];
  });
  // Oldest first: a list is in the order of filing.
  for (const [minutes, title, tool_name, kind, impact, status] of [...shown, ...older].reverse()) {
    const { id } = store.insert({ kind, title, summary: title, tool_name, impact }, null);
    store.update(id, { status });
    // biome-ignore lint/complexity/useLiteralKeys: private, and only filing sets the time.
    store["sql"].run("UPDATE reports SET created_at = ? WHERE id = ?", ago(minutes), id);
  }
}

const css = (path: string) => Bun.file(join(ROOT, "packages/design/src", path)).text();
const styles = `${await css("tokens.css")}${await css("palette.css")}
  body { margin: 0; overflow: hidden; font-family: var(--brutal-font-body); }
  .stage { position: relative; height: 100vh; overflow: hidden; background: var(--stage); }
  :root { --stage: oklch(0.955 0 0); --bar: oklch(0.985 0 0); --edge: oklch(0 0 0 / 12%); --deep: 14%; }
  .dark { --stage: oklch(0.2 0 0); --bar: oklch(0.18 0 0); --edge: oklch(1 0 0 / 16%); --deep: 60%; }
  .window { position: absolute; overflow: hidden; border-radius: 9px; background: var(--background);
    box-shadow: 0 0 0 1px var(--edge), 0 2px 4px rgb(0 0 0 / 6%), 0 18px 40px -8px rgb(0 0 0 / var(--deep)); }
  .bar { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; height: 26px; padding: 0 10px;
    border-bottom: 1px solid var(--border); background: var(--bar); color: var(--muted-foreground); font-size: 10px; }
  .dots { display: flex; gap: 5px; }
  .dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--input); }
  iframe { display: block; border: 0; transform-origin: 0 0; }`;

interface Window {
  path: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The width the app is laid out for; it is scaled to the window's. */
  viewport: number;
  /** Only the page, from this far down it, with no window around it. */
  from?: number;
}
const reports = `/projects/${billing}`;
const STAGES: Record<string, { width: number; height: number; windows: Window[] }> = {
  app: {
    width: 672,
    height: 566,
    windows: [
      { path: "/", x: 24, y: 24, width: 560, height: 600, viewport: 760 },
      { path: reports, x: 72, y: 296, width: 576, height: 300, viewport: 850, from: 64 },
    ],
  },
  "app-narrow": {
    width: 342,
    height: 499,
    windows: [
      { path: "/", x: 14, y: 14, width: 290, height: 600, viewport: 390 },
      { path: reports, x: 34, y: 278, width: 294, height: 280, viewport: 400, from: 64 },
    ],
  },
};

const BAR = `<div class="bar"><span class="dots"><i></i><i></i><i></i></span><span>brutal.example.com</span></div>`;

function stage(name: string, theme: string): string {
  const { windows } = STAGES[name] ?? { windows: [] };
  const drawn = windows.map((w) => {
    const scale = w.width / w.viewport;
    return `<div class="window" style="left:${w.x}px;top:${w.y}px;width:${w.width}px;height:${w.height}px">
      ${w.from ? "" : BAR}
      <iframe src="${w.path}" scrolling="no" style="width:${w.viewport}px;height:${w.height / scale + (w.from ?? 0)}px;transform:scale(${scale}) translateY(-${w.from ?? 0}px)"></iframe>
    </div>`;
  });
  // The app reads its theme from this origin's storage, so it is set before the frames load.
  return `<!doctype html><html class="${theme}"><meta charset="utf-8"><style>${styles}</style>
    <script>localStorage.setItem("brutal-theme", "${theme}")</script><div class="stage">${drawn.join("")}</div></html>`;
}

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    const [, page, name = "", theme = ""] = pathname.split("/");
    if (page === "stage") {
      return new Response(stage(name, theme), { headers: { "content-type": "text/html" } });
    }
    // No request to npm for the update notice.
    if (pathname === "/api/update") return Response.json({ available: false });
    if (pathname.startsWith("/api/")) return instance.call(`${pathname}${search}`, { cookie });
    const file = Bun.file(join(APP, pathname));
    return new Response(
      pathname !== "/" && (await file.exists()) ? file : Bun.file(join(APP, "index.html")),
    );
  },
});

const pages = Object.keys(STAGES).flatMap((name) =>
  ["light", "dark"].map((theme) => ({ name, theme })),
);
if (process.argv.includes("--serve")) {
  for (const { name, theme } of pages) console.log(`${server.url}stage/${name}/${theme}`);
} else {
  mkdirSync(OUT, { recursive: true });
  for (const { name, theme } of pages) {
    const { width = 0, height = 0 } = STAGES[name] ?? {};
    const file = join(OUT, `${name}${theme === "dark" ? "-dark" : ""}.png`);
    const chromium = Bun.spawn(
      [
        process.env.CHROMIUM ?? "chromium",
        "--headless",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        `--window-size=${width},${height}`,
        "--virtual-time-budget=5000",
        `--screenshot=${file}`,
        `${server.url}stage/${name}/${theme}`,
      ],
      { stdout: "ignore", stderr: "pipe" },
    );
    if ((await chromium.exited) !== 0) throw new Error(await new Response(chromium.stderr).text());
    console.log(file);
  }
  server.stop(true);
}
