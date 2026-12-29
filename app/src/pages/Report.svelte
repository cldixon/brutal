<script lang="ts">
import { STATUSES } from "@brutal-ai/schema/constants";
import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
import ExternalLinkIcon from "@lucide/svelte/icons/external-link";
import { Badge } from "$lib/components/ui/badge/index.js";
import { Button } from "$lib/components/ui/button/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import { api, message, type Report, when, words } from "../api";
import CreateIssue from "../CreateIssue.svelte";
import { confirm } from "../confirm.svelte";
import { navigate } from "../router.svelte";

let { projectId, reportId }: { projectId: string; reportId: string } = $props();

let report = $state<Report | null>(null);
let issueUrl = $state("");
let error = $state("");

$effect(() => {
  api<Report>(`/projects/${projectId}/reports/${reportId}`)
    .then(show)
    .catch((e) => (error = message(e)));
});

function show(r: Report) {
  report = r;
  issueUrl = r.issue_url ?? "";
}

async function update(change: { status?: string; issue_url?: string | null }) {
  error = "";
  try {
    show(
      await api<Report>(`/projects/${projectId}/reports/${reportId}`, {
        method: "PATCH",
        body: change,
      }),
    );
  } catch (e) {
    error = message(e);
  }
}

async function remove() {
  const yes = await confirm({
    title: "Delete this report?",
    text: "It can't be brought back.",
    action: "Delete report",
  });
  if (!yes) return;
  error = "";
  try {
    await api(`/projects/${projectId}/reports/${reportId}`, { method: "DELETE" });
    navigate(`/projects/${projectId}`);
  } catch (e) {
    error = message(e);
  }
}

const calls = $derived(report?.context.recent_tool_calls ?? []);
const context = $derived(
  Object.entries(report?.context ?? {}).filter(
    ([k]) => k !== "recent_tool_calls" && k !== "metadata",
  ),
);
const metadata = $derived(Object.entries(report?.context.metadata ?? {}));
const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? null, null, 2));
const block =
  "rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]";
</script>

<nav aria-label="Breadcrumb" class="flex items-center gap-1.5 text-muted-foreground">
  <a href="/" class="hover:text-foreground">Projects</a>
  <ChevronRightIcon class="size-3.5" />
  <a href={`/projects/${projectId}`} class="hover:text-foreground">Reports</a>
</nav>
{#if error}<p class="mt-4 text-destructive" role="alert">{error}</p>{/if}
{#if report}
  <div class="mt-4 grid items-start gap-8 lg:grid-cols-[1fr_18rem]">
    <article class="min-w-0">
      <div class="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{words(report.kind)}</Badge>
        {#if report.impact}<Badge variant="outline">{words(report.impact)}</Badge>{/if}
        {#if report.tool_name}<code class="font-mono text-xs">{report.tool_name}</code>{/if}
        <span class="text-muted-foreground">{when(report.created_at)}</span>
      </div>
      <h1 class="mt-3 text-xl font-semibold [overflow-wrap:anywhere]">{report.title}</h1>
      <p class="mt-2 text-base [overflow-wrap:anywhere]">{report.summary}</p>

      {#if report.details}
        <h2 class="mt-7 mb-2 font-medium">Details</h2>
        <p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{report.details}</p>
      {/if}
      {#if report.tool_input}
        <h2 class="mt-7 mb-2 font-medium">Tool input</h2>
        <pre class={block}>{report.tool_input}</pre>
      {/if}
      {#if report.tool_output}
        <h2 class="mt-7 mb-2 font-medium">Tool output</h2>
        <pre class={block}>{report.tool_output}</pre>
      {/if}
      {#if report.user_impact}
        <h2 class="mt-7 mb-2 font-medium">User impact</h2>
        <p class="[overflow-wrap:anywhere]">{report.user_impact}</p>
      {/if}

      <h2 class="mt-7 mb-2 font-medium">Recent tool calls</h2>
      {#if calls.length === 0}
        <p class="text-muted-foreground">None attached.</p>
      {:else}
        <ol class="divide-y rounded-lg border">
          {#each calls as t, i (i)}
            <li class="space-y-2 p-4">
              <p class="flex flex-wrap items-center gap-2">
                <code class="font-mono text-xs font-medium">{t.name}</code>
                {#if t.status}<Badge variant={t.status === "error" ? "destructive" : "outline"}>{t.status}</Badge>{/if}
                {#if t.latency_ms !== undefined}<span class="text-muted-foreground">{t.latency_ms} ms</span>{/if}
              </p>
              {#if t.args !== undefined}<pre class={block}>{text(t.args)}</pre>{/if}
              {#if t.error !== undefined || t.result !== undefined}<pre class={block}>{t.error ?? text(t.result)}</pre>{/if}
            </li>
          {/each}
        </ol>
      {/if}

      {#if context.length}
        <h2 class="mt-7 mb-2 font-medium">Context</h2>
        <dl class="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {#each context as [k, v] (k)}
            <dt class="text-muted-foreground">{words(k)}</dt>
            <dd class="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{text(v)}</dd>
          {/each}
        </dl>
      {/if}
      {#if metadata.length}
        <h2 class="mt-7 mb-2 font-medium">Metadata</h2>
        <dl class="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {#each metadata as [k, v] (k)}
            <dt class="text-muted-foreground [overflow-wrap:anywhere]">{k}</dt>
            <dd class="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{text(v)}</dd>
          {/each}
        </dl>
      {/if}
    </article>

    <aside aria-label="Triage" class="space-y-4 rounded-lg border p-4 lg:sticky lg:top-6">
      <div class="grid gap-2">
        <Label for="status">Status</Label>
        <Select.Root type="single" value={report.status} onValueChange={(status) => update({ status })}>
          <Select.Trigger id="status" class="w-full">{words(report.status)}</Select.Trigger>
          <Select.Content>
            {#each STATUSES as s (s)}<Select.Item value={s} label={words(s)} />{/each}
          </Select.Content>
        </Select.Root>
      </div>
      {#if !report.issue_url}
        <CreateIssue {projectId} {reportId} onCreated={show} />
      {/if}
      <form class="grid gap-2" onsubmit={(e) => { e.preventDefault(); update({ issue_url: issueUrl || null }); }}>
        <Label for="issue">{report.issue_url ? "Issue" : "Or link an issue"}</Label>
        <div class="flex gap-2">
          <Input id="issue" type="url" bind:value={issueUrl} placeholder="https://…" />
          <Button type="submit" variant="outline" disabled={issueUrl === (report.issue_url ?? "")}>Save</Button>
        </div>
        {#if report.issue_url}
          <a class="inline-flex items-center gap-1.5 underline underline-offset-4" href={report.issue_url} rel="noopener noreferrer" target="_blank">Open it <ExternalLinkIcon class="size-3.5" /></a>
        {/if}
      </form>
      <div class="border-t pt-4"><Button variant="destructive" class="w-full" onclick={remove}>Delete report</Button></div>
    </aside>
  </div>
{/if}
