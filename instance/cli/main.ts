/** The `brutal` commands by name. brutal.ts wires them to the terminal, cf and the machine. */
import { cfReason } from "./cf.ts";
import { CliError, type Ctx } from "./context.ts";
import { keys, projects, test } from "./data.ts";
import { ci, destroy, logs, secrets, status, update } from "./manage.ts";
import { access, deploy, dev, setup } from "./setup.ts";

export const USAGE = `Usage: brutal <command>        (in an instance's folder: bun run <command>)

Start
  setup            Check the Cloudflare account, make what is missing, and deploy. Asks for a Worker
                   name, a domain and your email, or takes --worker, --domain ("" for workers.dev)
                   and --email. --dry-run says what it would do and changes nothing
  test             Prove it works: file a report as an agent, read and delete it as a developer

Use
  projects         List projects; projects create <name> makes one
  keys             List a project's keys; keys create --kind ingest|read makes one. --project <id or
                   name> picks the project, --env-file <file> writes the key there and doesn't show
                   it; keys revoke <key id> ends one
                   projects, keys and status take --json

Look after
  status           The URL, the versions installed and running, the owner. Reads only
  deploy           Deploy what is installed (--dry-run builds and checks only). --check runs the
                   test after, and puts the version from before back if it fails
  update [version] Move to the latest version, or the one given, and deploy it
  logs             Live logs
  secrets          List secrets; secrets set <NAME> sets one
  access           Make or correct the Cloudflare Access application (setup does this too)
  ci               Make a Cloudflare token for deploy on push and store it in GitHub
  dev              Run it on http://localhost:8787, with no Cloudflare account
  destroy          Delete it from Cloudflare, after listing what goes (--dry-run only lists;
                   --yes <the Worker's name> answers for a script)`;

/** Resolves to an exit code, or to nothing for 0. */
type Command = (ctx: Ctx, argv: string[]) => Promise<unknown>;

const COMMANDS: Record<string, Command> = {
  setup,
  test,
  projects,
  keys,
  status,
  deploy,
  update,
  logs,
  secrets,
  access,
  ci,
  dev,
  destroy,
};

/** Runs one command line; resolves to the exit code. */
export async function main(argv: string[], ctx: Ctx): Promise<number> {
  const [name = "help", ...rest] = argv;
  if (["help", "--help", "-h"].includes(name) || rest.includes("--help")) {
    ctx.log(USAGE);
    return 0;
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    ctx.log(`Unknown command: ${name}\n\n${USAGE}`);
    return 1;
  }
  try {
    const code = await command(ctx, rest);
    return typeof code === "number" ? code : 0;
  } catch (e) {
    ctx.log(e instanceof CliError ? e.message : `${name} failed: ${cfReason(e)}`);
    return 1;
  }
}
