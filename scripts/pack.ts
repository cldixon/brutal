#!/usr/bin/env bun
/**
 * Builds the publishable packages into dist/ (or --out <dir>) and packs each into a tarball there:
 *
 *   @brutal-ai/schema   the report schema and tool definition (and its constants, zod-free)
 *   @brutal-ai/sdk      the TypeScript SDK
 *   @brutal-ai/server   an instance: the prebuilt Worker, the web app and the brutal command
 *   create-brutal-ai    `bun create brutal-ai`, which depends on the matching @brutal-ai/server
 *
 * All share worker/package.json's version and are released together (release.yml). Nothing here
 * publishes. The web app must be built first (`bun run build`).
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { $ } from "bun";

const root = join(import.meta.dirname, "..");
const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
const dist = resolve(values.out ?? join(root, "dist"));
const workerDir = join(root, "worker");
const workerPkg = JSON.parse(readFileSync(join(workerDir, "package.json"), "utf-8")) as {
  version: string;
  devDependencies: { cf: string; wrangler: string };
};
const { version } = workerPkg;
// The cf and wrangler an instance is built and tested with: the owner's folder installs these.
const { cf, wrangler } = workerPkg.devDependencies;
const repository = (directory: string) => ({
  type: "git",
  url: "git+https://github.com/cldixon/brutal.git",
  directory,
});
const zod: string = JSON.parse(
  readFileSync(join(root, "packages", "schema", "package.json"), "utf-8"),
).dependencies.zod;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

/** Packs a finished folder, with the licence in it. */
async function pack(dir: string, name: string): Promise<void> {
  cpSync(join(root, "LICENSE"), join(dir, "LICENSE"));
  await $`bun pm pack --destination ${dist} --quiet`.cwd(dir).quiet();
  console.log(`✓ Packed ${name}@${version}`);
}

/** Bundles one file; an executable one starts with bun's shebang. */
async function bundle(
  entry: string,
  outdir: string,
  naming: string,
  options: { target: "node" | "bun"; define?: Record<string, string>; executable?: boolean },
): Promise<void> {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir,
    naming,
    format: "esm",
    target: options.target,
    define: options.define,
    external: ["cf", "cf/*", "wrangler", "wrangler/*"],
  });
  if (!result.success) throw new AggregateError(result.logs, `Couldn't bundle ${entry}`);
  if (!options.executable) return;
  const file = join(outdir, naming);
  const text = readFileSync(file, "utf-8");
  if (!text.startsWith("#!")) writeFileSync(file, `#!/usr/bin/env bun\n${text}`);
  chmodSync(file, 0o755);
}

const PACKAGES = [
  {
    dir: "schema",
    name: "@brutal-ai/schema",
    description: "Brutal's report schema and report_feedback tool",
    entries: ["index", "constants"],
    dependencies: { zod },
  },
  {
    dir: "sdk",
    name: "@brutal-ai/sdk",
    description:
      "Brutal's TypeScript SDK: the report_feedback tool and a recorder of recent tool calls",
    entries: ["index"],
    dependencies: { "@brutal-ai/schema": version },
  },
] as const;

for (const pkg of PACKAGES) {
  const src = join(root, "packages", pkg.dir);
  const out = join(dist, pkg.dir);
  const entrypoints = pkg.entries.map((e) => join(src, "src", `${e}.ts`));
  // ESM with dependencies left as imports.
  const result = await Bun.build({
    entrypoints,
    outdir: out,
    format: "esm",
    target: "browser",
    naming: "[name].js",
    external: Object.keys(pkg.dependencies),
    define: { BRUTAL_SDK_VERSION: JSON.stringify(version) },
  });
  if (!result.success) throw new AggregateError(result.logs, `Couldn't bundle ${pkg.name}`);
  // Declarations, from the package's own folder, where the isolated linker put its dependencies.
  await $`bunx tsc ${entrypoints} --declaration --emitDeclarationOnly --outDir ${out} --strict --target ES2022 --lib ES2022,DOM --module ESNext --moduleResolution bundler --skipLibCheck --types bun`.cwd(
    src,
  );
  writeFileSync(
    join(out, "README.md"),
    `# ${pkg.name}\n\n${pkg.description}. See [Brutal](https://github.com/cldixon/brutal).\n`,
  );
  const exports = Object.fromEntries(
    pkg.entries.map((e) => [
      e === "index" ? "." : `./${e}`,
      { types: `./${e}.d.ts`, default: `./${e}.js` },
    ]),
  );
  writeFileSync(
    join(out, "package.json"),
    `${JSON.stringify(
      {
        name: pkg.name,
        version,
        description: pkg.description,
        license: "MIT",
        type: "module",
        repository: repository(`packages/${pkg.dir}`),
        exports,
        files: [...pkg.entries.flatMap((e) => [`${e}.js`, `${e}.d.ts`]), "README.md", "LICENSE"],
        dependencies: pkg.dependencies,
      },
      null,
      2,
    )}\n`,
  );
  await pack(out, pkg.name);
}

// ------------------------------------------------------------------ @brutal-ai/server

const server = join(dist, "server");
mkdirSync(server);
// The Worker doesn't depend on any owner's settings: cf builds it from this repository's config.
const output = join(workerDir, ".cloudflare", "output");
rmSync(output, { recursive: true, force: true });
await $`bunx cf build`
  .cwd(workerDir)
  .env({ ...process.env, CF_SEND_TELEMETRY: "false" })
  .quiet();
const built = join(output, "v0", "workers", "default");
if (!existsSync(join(built, "assets", "index.html"))) {
  throw new Error("The web app isn't built: run `bun run build` first.");
}
cpSync(join(built, "bundle"), join(server, "worker"), { recursive: true });
cpSync(join(built, "assets"), join(server, "assets"), { recursive: true });
const instanceDir = join(root, "instance");
await bundle(join(instanceDir, "config.ts"), server, "config.js", { target: "node" });
await bundle(join(instanceDir, "cli", "brutal.ts"), server, "cli.js", {
  target: "bun",
  executable: true,
});
cpSync(join(instanceDir, "package"), server, { recursive: true });
writeFileSync(
  join(server, "package.json"),
  `${JSON.stringify(
    {
      name: "@brutal-ai/server",
      version,
      description:
        "A self-hosted Brutal instance on Cloudflare: feedback from agents on their tools",
      license: "MIT",
      type: "module",
      homepage: "https://thatsbrutal.fyi",
      repository: repository("instance"),
      bin: { brutal: "cli.js" },
      exports: {
        "./config": { types: "./config.d.ts", default: "./config.js" },
        "./wrangler": "./wrangler.js",
        "./package.json": "./package.json",
      },
      files: [
        "cli.js",
        "config.js",
        "config.d.ts",
        "wrangler.js",
        "worker",
        "assets",
        "README.md",
        "LICENSE",
      ],
      peerDependencies: { cf, wrangler },
      engines: { bun: ">=1.2.0" },
    },
    null,
    2,
  )}\n`,
);
await pack(server, "@brutal-ai/server");

// ------------------------------------------------------------------ create-brutal-ai

const create = join(dist, "create");
mkdirSync(create);
await bundle(join(root, "create-brutal-ai", "src", "index.ts"), create, "index.js", {
  target: "bun",
  executable: true,
  define: {
    BRUTAL_VERSION: JSON.stringify(version),
    CF_VERSION: JSON.stringify(cf),
    WRANGLER_VERSION: JSON.stringify(wrangler),
  },
});
writeFileSync(
  join(create, "README.md"),
  "# create-brutal-ai\n\nMake your own [Brutal](https://thatsbrutal.fyi) instance on Cloudflare:\n\n```sh\nbun create brutal-ai my-brutal\n```\n",
);
writeFileSync(
  join(create, "package.json"),
  `${JSON.stringify(
    {
      name: "create-brutal-ai",
      version,
      description: "Make your own Brutal instance on Cloudflare",
      license: "MIT",
      type: "module",
      homepage: "https://thatsbrutal.fyi",
      repository: repository("create-brutal-ai"),
      bin: { "create-brutal-ai": "index.js" },
      files: ["index.js", "README.md", "LICENSE"],
      engines: { bun: ">=1.2.0" },
    },
    null,
    2,
  )}\n`,
);
await pack(create, "create-brutal-ai");
