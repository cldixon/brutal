<script lang="ts">
import CheckIcon from "@lucide/svelte/icons/check";
import LoaderIcon from "@lucide/svelte/icons/loader-circle";
import Copy from "$lib/components/Copy.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import * as Tabs from "$lib/components/ui/tabs/index.js";
import { api, type KeyInfo, message, type Project, type Report } from "../api";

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
    <p class="text-muted-foreground" role="status">Your new {kind} key is filled in. Copy it now: it won't be shown again.</p>
  {:else}
    <Button variant="outline" disabled={making} onclick={() => makeKey(kind, name)}>Create a key and fill it in</Button>
  {/if}
{/snippet}

<div class="max-w-3xl space-y-8">
  <div class="flex min-h-12 flex-wrap items-center gap-2.5 rounded-lg border px-4 py-2" role="status">
    {#if first}
      <CheckIcon class="size-4" />
      <span class="min-w-0 flex-1 truncate">Receiving reports. Latest: {first.title}</span>
      <Button variant="outline" size="sm" href={`/projects/${project.id}/reports/${first.id}`}>View</Button>
    {:else}
      <LoaderIcon class="size-4 text-muted-foreground motion-safe:animate-spin" />
      <span class="text-muted-foreground">Waiting for the first report</span>
    {/if}
  </div>

  <section>
    <h2 class="font-medium">Feedback server</h2>
    <p class="mb-3 text-muted-foreground">For the agent using your tools. Its one tool, <code class="font-mono text-xs">report_feedback</code>, files reports and can't read them.</p>
    <Tabs.Root bind:value={way}>
      <div class="overflow-x-auto">
        <Tabs.List>
          <Tabs.Trigger value="claude">Claude</Tabs.Trigger>
          <Tabs.Trigger value="code">Claude Code</Tabs.Trigger>
          <Tabs.Trigger value="mcp">MCP client</Tabs.Trigger>
          <Tabs.Trigger value="sdk">TypeScript</Tabs.Trigger>
          <Tabs.Trigger value="http">HTTP</Tabs.Trigger>
        </Tabs.List>
      </div>
      <div class="mt-2 space-y-3">
        {#if way === "claude"}
          <p>In Claude's <a class="underline underline-offset-4" href="https://claude.ai/settings/connectors" rel="noopener noreferrer" target="_blank">connector settings</a>, add a custom connector with this URL. When it asks, pick {project.name}.</p>
          <Copy text={`${origin}/feedback/mcp`} />
        {:else if way === "code"}
          <Copy text={`claude mcp add --transport http brutal ${origin}/feedback/mcp --header "Authorization: Bearer ${ingest}"`} />
        {:else if way === "mcp"}
          <p>Streamable HTTP. A client that supports OAuth needs only the URL.</p>
          <Copy text={JSON.stringify({ mcpServers: { brutal: { type: "http", url: `${origin}/feedback/mcp`, headers: { Authorization: `Bearer ${ingest}` } } } }, null, 2)} />
        {:else if way === "sdk"}
          <p>Also attaches the agent's recent tool calls to each report. <a class="underline underline-offset-4" href="https://thatsbrutal.fyi/docs/connect" rel="noopener noreferrer" target="_blank">SDK docs</a>. Publishing an MCP server? <a class="underline underline-offset-4" href="https://thatsbrutal.fyi/docs/mcp-servers" rel="noopener noreferrer" target="_blank">Build feedback into it</a>.</p>
          <Copy text="bun add @brutal-ai/sdk" />
          <Copy text={`import { createBrutal } from "@brutal-ai/sdk";\n\nconst brutal = createBrutal({\n  endpoint: "${origin}",\n  ingestKey: process.env.BRUTAL_INGEST_KEY,\n});`} />
          <Copy text={`BRUTAL_INGEST_KEY=${ingest}`} />
        {:else}
          <Copy text={`curl -X POST ${origin}/v1/reports \\\n  -H "Authorization: Bearer ${ingest}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"kind":"friction","title":"Rejects 2024-25","summary":"The year filter refused a range.","tool_name":"search_parts"}'`} />
        {/if}
        {#if way !== "claude"}{@render key("ingest", NAMES[way] ?? "Agent")}{/if}
        {#if error}<p class="text-destructive" role="alert">{error}</p>{/if}
      </div>
    </Tabs.Root>
  </section>

  <section>
    <h2 class="font-medium">Test it</h2>
    <p class="mb-3 text-muted-foreground">Ask the connected agent:</p>
    <Copy text="Use report_feedback to file one test report, so I can check that Brutal is connected." />
  </section>

  <section>
    <h2 class="font-medium">Review server</h2>
    <p class="mb-3 text-muted-foreground">For your coding agent: it lists, reads and triages this project's reports.</p>
    <div class="space-y-3">
      <Copy text={`${origin}/review/mcp`} label="Copy the URL" />
      <Copy text={`claude mcp add --transport http brutal-review ${origin}/review/mcp --header "Authorization: Bearer ${read}"`} />
      {@render key("read", "Claude Code review")}
    </div>
  </section>
</div>
