<script lang="ts">
import CheckIcon from "@lucide/svelte/icons/check";
import KeyRoundIcon from "@lucide/svelte/icons/key-round";
import LoaderIcon from "@lucide/svelte/icons/loader-circle";
import { Button } from "$lib/components/ui/button/index.js";
import * as Tabs from "$lib/components/ui/tabs/index.js";
import { api, type KeyInfo, message, type Project, type Report } from "../api";
import Copy from "../Copy.svelte";

/** Connects an agent to a project, and watches for its first report. */
let { project }: { project: Project } = $props();

const origin = location.origin;
let way = $state("claude");
// Shown once, so they live only on this page: the keys made here, for the commands below.
let secrets = $state<Partial<Record<KeyInfo["kind"], string>>>({});
let making = $state(false);
let error = $state("");
let first = $state<Report | null>(null);

const ingest = $derived(secrets.ingest ?? "<ingest key>");
const read = $derived(secrets.read ?? "<read key>");

const NAMES: Record<string, string> = {
  code: "Claude Code",
  mcp: "MCP client",
  sdk: "SDK",
  http: "HTTP client",
};

async function makeKey(kind: KeyInfo["kind"], name: string) {
  making = true;
  error = "";
  try {
    const made = await api<{ secret: string }>(`/projects/${project.id}/keys`, {
      method: "POST",
      body: { kind, name },
    });
    secrets[kind] = made.secret;
  } catch (e) {
    error = message(e);
  } finally {
    making = false;
  }
}

// Ask every few seconds, while the page is visible, until there is a report.
$effect(() => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  async function look() {
    if (!document.hidden) {
      const r = await api<{ reports: Report[] }>(`/projects/${project.id}/reports?limit=1`).catch(
        () => null,
      );
      if (stopped) return;
      first = r?.reports[0] ?? null;
    }
    if (!first) timer = setTimeout(look, 4000);
  }
  look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
});
</script>

{#snippet key(kind: KeyInfo["kind"], name: string)}
  {#if secrets[kind]}
    <p class="flex items-center gap-2 font-semibold" role="status"><CheckIcon class="size-4" /> Your new {kind} key is in it. Copy it now: it isn't shown again.</p>
  {:else}
    <Button variant="outline" disabled={making} onclick={() => makeKey(kind, name)}><KeyRoundIcon /> Make a key and fill it in</Button>
  {/if}
{/snippet}

{#snippet step(n: number, title: string)}
  <h2 class="flex items-center gap-3 text-2xl">
    <span class="flex size-9 shrink-0 items-center justify-center bg-foreground text-lg text-background" aria-hidden="true">{n}</span>
    {title}
  </h2>
{/snippet}

<div class="space-y-10">
  <section>
    {@render step(1, "Give your agent the tool")}
    <p class="mt-2 mb-4 text-muted-foreground">It gets <code class="font-mono">report_feedback</code> and nothing else. It never sees the reports.</p>
    <Tabs.Root bind:value={way}>
      <Tabs.List>
        <Tabs.Trigger value="claude">Claude</Tabs.Trigger>
        <Tabs.Trigger value="code">Claude Code</Tabs.Trigger>
        <Tabs.Trigger value="mcp">Any MCP client</Tabs.Trigger>
        <Tabs.Trigger value="sdk">TypeScript</Tabs.Trigger>
        <Tabs.Trigger value="http">HTTP</Tabs.Trigger>
      </Tabs.List>
      <div class="mt-4 space-y-3">
        {#if way === "claude"}
          <p>In Claude, open <a class="underline underline-offset-4" href="https://claude.ai/settings/connectors" rel="noopener noreferrer" target="_blank">Settings → Connectors</a>, add a custom connector with this URL, then pick <strong>{project.name}</strong> when it asks.</p>
          <Copy text={`${origin}/feedback/mcp`} />
        {:else if way === "code"}
          <Copy text={`claude mcp add --transport http brutal ${origin}/feedback/mcp --header "Authorization: Bearer ${ingest}"`} />
        {:else if way === "mcp"}
          <p>A remote server over streamable HTTP, with a key in its header. A client that speaks OAuth needs only the URL.</p>
          <Copy text={JSON.stringify({ mcpServers: { brutal: { type: "http", url: `${origin}/feedback/mcp`, headers: { Authorization: `Bearer ${ingest}` } } } }, null, 2)} />
        {:else if way === "sdk"}
          <p>For an agent you build. It also attaches the agent's recent tool calls to each report. <a class="underline underline-offset-4" href="https://thatsbrutal.fyi/docs/connect" rel="noopener noreferrer" target="_blank">How to wrap your tools</a></p>
          <Copy text="bun add @brutal-ai/sdk" />
          <Copy text={`import { createBrutal } from "@brutal-ai/sdk";\n\nconst brutal = createBrutal({\n  endpoint: "${origin}",\n  ingestKey: process.env.BRUTAL_INGEST_KEY,\n});`} />
          <Copy text={`BRUTAL_INGEST_KEY=${ingest}`} />
        {:else}
          <p>From any language. Run it once to see a report arrive below.</p>
          <Copy text={`curl -X POST ${origin}/v1/reports \\\n  -H "Authorization: Bearer ${ingest}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"kind":"friction","title":"Rejects 2024-25","summary":"The year filter refused a range.","tool_name":"search_parts"}'`} />
        {/if}
        {#if way !== "claude"}{@render key("ingest", NAMES[way] ?? "Agent")}{/if}
        {#if error}<p class="font-semibold text-destructive" role="alert">{error}</p>{/if}
      </div>
    </Tabs.Root>
  </section>

  <section>
    {@render step(2, "Get the first report")}
    <p class="mt-2 mb-4 text-muted-foreground">Use your tools through the agent as usual: it reports when one lets it down. Or have it say hello:</p>
    <Copy text="Use report_feedback to file one test report, so I can check that Brutal is connected." />
    <div class="mt-4 flex min-h-14 flex-wrap items-center gap-3 border-2 px-4 py-3" role="status">
      {#if first}
        <CheckIcon class="size-5" />
        <span><strong>It's working.</strong> Latest: {first.title}</span>
        <Button class="ml-auto" href={`/projects/${project.id}/reports/${first.id}`}>Read it</Button>
      {:else}
        <LoaderIcon class="size-5 motion-safe:animate-spin" />
        <span>Waiting for the first report. This page notices when it lands.</span>
      {/if}
    </div>
  </section>

  <section>
    {@render step(3, "Let your coding agent fix it")}
    <p class="mt-2 mb-4 text-muted-foreground">
      A second server, for the agent that works on your code: it lists, reads and triages this
      project's reports. In Claude, add <code class="font-mono [overflow-wrap:anywhere]">{origin}/review/mcp</code> as another connector. In Claude Code:
    </p>
    <div class="space-y-3">
      <Copy text={`claude mcp add --transport http brutal-review ${origin}/review/mcp --header "Authorization: Bearer ${read}"`} />
      {@render key("read", "Claude Code review")}
    </div>
  </section>
</div>
