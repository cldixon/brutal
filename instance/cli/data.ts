/**
 * `brutal projects`, `keys` and `test`: what the web app does signed in, from the command line, so
 * a coding agent can take an instance from deployed to receiving reports with nobody at a
 * browser. They write the accounts database with the Worker's own functions
 * (worker/src/accounts.ts), under the owner's Cloudflare login.
 */
import { join } from "node:path";
import type { Deployment } from "../../worker/settings.ts";
import {
  createKey,
  createProject,
  instanceOwner,
  type KeyKind,
  listKeys,
  listProjects,
  type Project,
  revokeKey,
  type User,
} from "../../worker/src/accounts.ts";
import {
  accountsDb,
  CliError,
  type Ctx,
  deployment,
  firstLine,
  instanceUrl,
  parseArgs,
} from "./context.ts";
import { answers } from "./setup.ts";

interface Open {
  d: Deployment;
  db: D1Database;
  owner: User;
  url: string;
}

async function open(ctx: Ctx): Promise<Open> {
  const d = deployment(ctx);
  const [db, url] = await Promise.all([accountsDb(ctx, d), instanceUrl(ctx, d)]);
  const owner = db && (await instanceOwner(db).catch(() => null));
  if (!db || !owner || !url) {
    throw new CliError(`${d.name} isn't set up yet: run \`bun run setup\`.`);
  }
  return { d, db, owner, url };
}

export const mcpUrls = (url: string) => ({
  feedback: `${url}/feedback/mcp`,
  review: `${url}/review/mcp`,
});

/** The project named by id or exact name; the only one when none is named. */
async function findProject({ db, owner }: Open, wanted: string | undefined): Promise<Project> {
  const all = await listProjects(db, owner.id);
  const hits = wanted ? all.filter((p) => p.id === wanted || p.name === wanted) : all;
  if (hits.length === 1 && hits[0]) return hits[0];
  const list = (hits.length ? hits : all).map((p) => `  ${p.id}  ${p.name}`).join("\n");
  if (!all.length) throw new CliError('No projects yet: `bun run projects create "My agent"`.');
  throw new CliError(
    `${wanted ? `${hits.length ? "Several projects are" : "No project is"} called ${wanted}` : "Which project? Pass --project <id or name>"}:\n${list}`,
  );
}

export async function projects(ctx: Ctx, argv: string[]): Promise<void> {
  const { rest, on } = parseArgs(argv, [], ["json"]);
  const [sub = "list", ...words] = rest;
  if (sub === "list") {
    const at = await open(ctx);
    const all = await listProjects(at.db, at.owner.id);
    if (on.has("json")) return ctx.log(JSON.stringify(all, null, 2));
    ctx.log(all.map((p) => `${p.id}  ${p.name}`).join("\n") || "No projects yet.");
    return;
  }
  if (sub !== "create") throw new CliError("Use `projects list` or `projects create <name>`.");
  const name = words.join(" ").trim();
  if (!name || name.length > 80) {
    throw new CliError(
      'A project needs a name, up to 80 characters: `projects create "My agent"`.',
    );
  }
  const at = await open(ctx);
  // Named once: an agent that runs its steps again gets the same project, not a second one.
  const existing = (await listProjects(at.db, at.owner.id)).find((p) => p.name === name);
  const project = existing ?? (await createProject(at.db, at.owner.id, name));
  if (on.has("json")) return ctx.log(JSON.stringify(project, null, 2));
  ctx.log(
    `${existing ? "Already there" : "Made"}: ${project.name} (${project.id})\n${at.url}/projects/${project.id}\n\nNext, a key for the agent that will report: bun run keys create --project ${project.id} --kind ingest`,
  );
}

const KINDS: KeyKind[] = ["ingest", "read"];
const ENV_NAME: Record<KeyKind, string> = { ingest: "BRUTAL_INGEST_KEY", read: "BRUTAL_READ_KEY" };

export async function keys(ctx: Ctx, argv: string[]): Promise<void> {
  const { flags, rest, on } = parseArgs(argv, ["project", "kind", "name", "env-file"], ["json"]);
  const [sub = "list", id] = rest;
  if (sub === "list") {
    const at = await open(ctx);
    const all = await listKeys(at.db, (await findProject(at, flags.project)).id);
    if (on.has("json")) return ctx.log(JSON.stringify(all, null, 2));
    ctx.log(all.map((k) => `${k.id}  ${k.kind.padEnd(6)}  ${k.name}`).join("\n") || "No keys yet.");
    return;
  }
  if (sub === "revoke") {
    if (!id) throw new CliError("Which key? `keys revoke <key id> --project <id or name>`.");
    const at = await open(ctx);
    const project = await findProject(at, flags.project);
    if (!(await revokeKey(at.db, project.id, id))) {
      throw new CliError(`${project.name} has no key ${id}.`);
    }
    ctx.log(`Revoked ${id}. Anything using it stops working.`);
    return;
  }
  if (sub !== "create") throw new CliError("Use `keys list`, `keys create` or `keys revoke`.");
  const kind = flags.kind as KeyKind;
  if (!KINDS.includes(kind)) {
    throw new CliError(
      "Pass --kind ingest (files reports: for the agent using your tools) or --kind read (also reads and triages: for you and your coding agent).",
    );
  }
  const at = await open(ctx);
  const project = await findProject(at, flags.project);
  const name = flags.name?.trim() || (kind === "ingest" ? "agent" : "coding agent");
  const envFile = flags["env-file"];
  if (envFile === "") throw new CliError("--env-file needs a file, such as .env.");
  const { key, secret } = await createKey(at.db, project.id, kind, name.slice(0, 80));
  const mcp = mcpUrls(at.url);
  const connect =
    kind === "ingest"
      ? `claude mcp add --transport http brutal ${mcp.feedback}`
      : `claude mcp add --transport http brutal-review ${mcp.review}`;

  if (envFile !== undefined) {
    // Written and not shown, so the key stays out of a terminal's or an agent's transcript.
    const path = envFile.startsWith("/") ? envFile : join(ctx.dir, envFile);
    ctx.writeFile(
      path,
      withEnv(ctx.readFile(path) ?? "", { BRUTAL_URL: at.url, [ENV_NAME[kind]]: secret }),
    );
    if (on.has("json")) return ctx.log(JSON.stringify({ project, key, url: at.url, mcp }, null, 2));
    ctx.log(
      `Made the ${kind} key ${key.name} (${key.id}) for ${project.name}. BRUTAL_URL and ${ENV_NAME[kind]} are in ${path}; keep that file out of git.`,
    );
    return;
  }
  if (on.has("json")) {
    return ctx.log(JSON.stringify({ project, key, secret, url: at.url, mcp }, null, 2));
  }
  ctx.log(
    `The ${kind} key ${key.name} for ${project.name}, shown only now:\n\n  ${secret}\n\nConnect Claude Code with it:\n\n  ${connect} --header "Authorization: Bearer ${secret}"`,
  );
}

/** A .env file's text with these variables set: changed in place, or added at the end. */
export function withEnv(text: string, vars: Record<string, string>): string {
  const lines = text
    .replace(/\n+$/, "")
    .split("\n")
    .filter((l, i) => l || i);
  for (const [name, value] of Object.entries(vars)) {
    const at = lines.findIndex((l) => l.startsWith(`${name}=`));
    if (at >= 0) lines[at] = `${name}=${value}`;
    else lines.push(`${name}=${value}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Posts to the instance. For its first minutes a new address is unknown to some of Cloudflare's
 * servers, which answer 404 with "error code: 1042" themselves: the Worker never saw the request,
 * so it is sent again. Any other answer is the instance's own, and final.
 */
async function post(ctx: Ctx, url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await ctx.fetch(url, { ...init, method: "POST" });
    const unknown = r.status === 404 && (await r.clone().text()).includes("error code: 1042");
    if (!unknown || attempt === 5) return r;
    await ctx.sleep(2000);
  }
}

/** Calls one tool of an MCP server; its answer's text. The servers are stateless. */
async function callTool(ctx: Ctx, url: string, key: string, name: string, args: object) {
  const r = await post(ctx, url, {
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  if (!r.ok) throw new Error(`${name} answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const { result } = (await r.json()) as { result?: { content?: { text?: string }[] } };
  return result?.content?.[0]?.text ?? "";
}

/**
 * Proves the instance works end to end: in a project made for it and removed after, an agent's
 * key files a report over the feedback server, a coding agent's key finds and deletes it over
 * the review server, and neither server answers without a key. `ms` is how long to wait for the
 * instance to answer steadily.
 */
export async function test(ctx: Ctx, argv: string[], ms = 120_000): Promise<void> {
  parseArgs(argv, []);
  const at = await open(ctx);
  const mcp = mcpUrls(at.url);
  const project = await createProject(at.db, at.owner.id, "brutal test (safe to delete)");
  const step = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try {
      const result = await run();
      ctx.log(`✓ ${what}`);
      return result;
    } catch (e) {
      throw new CliError(`✗ ${what}: ${firstLine(e)}`);
    }
  };
  try {
    const ingest = (await createKey(at.db, project.id, "ingest", "test")).secret;
    const read = (await createKey(at.db, project.id, "read", "test")).secret;
    await step(`${at.url} answers`, async () => {
      if (!(await answers(ctx, at.url, ms))) throw new Error(`not steadily, after ${ms / 1000} s`);
    });
    await step("both MCP servers refuse a call without a key", async () => {
      for (const url of Object.values(mcp)) {
        const { status } = await post(ctx, url);
        if (status !== 401) throw new Error(`${url} answered ${status}`);
      }
    });
    const title = `Test ${project.id}`;
    const id = await step("an agent files a report on the feedback server", async () => {
      const said = await callTool(ctx, mcp.feedback, ingest, "report_feedback", {
        kind: "other",
        title,
        summary: "Filed by `brutal test`.",
      });
      const found = /rep_\w+/.exec(said)?.[0];
      if (!found) throw new Error(said || "no report id");
      return found;
    });
    await step("a coding agent reads it on the review server", async () => {
      const listed = await callTool(ctx, mcp.review, read, "list_reports", {});
      if (!listed.includes(id)) throw new Error("the report isn't in the list");
    });
    await step("and deletes it", async () => {
      const said = await callTool(ctx, mcp.review, read, "delete_report", { id });
      if (!said.includes('"deleted": 1')) throw new Error(said);
    });
  } finally {
    await at.db.batch([
      at.db.prepare("DELETE FROM keys WHERE project_id = ?").bind(project.id),
      at.db.prepare("DELETE FROM projects WHERE id = ?").bind(project.id),
    ]);
  }
  ctx.log(`\n${at.d.name} works.`);
}
