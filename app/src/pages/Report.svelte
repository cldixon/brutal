<script lang="ts">
import { STATUSES } from "@brutal-ai/schema/constants";
import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
import ExternalLinkIcon from "@lucide/svelte/icons/external-link";
import TrashIcon from "@lucide/svelte/icons/trash-2";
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
  Object.entries(report?.context ?? {}).filter(([k]) => k !== "recent_tool_calls"),
);
const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? null, null, 2));
const block =
  "bg-muted p-3 font-mono text-[0.8125rem] whitespace-pre-wrap [overflow-wrap:anywhere]";
</script>

<a href={`/projects/${projectId}`} class="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"><ArrowLeftIcon class="size-4" /> Reports</a>
{#if error}<p class="mt-4 font-semibold text-destructive" role="alert">{error}</p>{/if}
{#if report}
  <div class="mt-4 grid items-start gap-10 lg:grid-cols-[1fr_19rem]">
    <article class="min-w-0">
      <div class="flex flex-wrap items-center gap-2">
        <Badge>{words(report.kind)}</Badge>
        {#if report.impact}<Badge variant="outline">{words(report.impact)}</Badge>{/if}
        {#if report.tool_name}<code class="font-mono text-sm">{report.tool_name}</code>{/if}
        <span class="text-sm text-muted-foreground">{when(report.created_at)}</span>
      </div>
      <h1 class="mt-3 text-3xl [overflow-wrap:anywhere]">{report.title}</h1>
      <p class="mt-4 text-lg [overflow-wrap:anywhere]">{report.summary}</p>

      {#if report.details}
        <h2 class="mt-8 mb-2 text-xl">Details</h2>
        <p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{report.details}</p>
      {/if}
      {#if report.user_impact}
        <h2 class="mt-8 mb-2 text-xl">What it cost the user</h2>
        <p class="[overflow-wrap:anywhere]">{report.user_impact}</p>
      {/if}

      <h2 class="mt-8 mb-2 text-xl">Recent tool calls</h2>
      {#if calls.length === 0}
        <p class="text-muted-foreground">None attached. The TypeScript SDK attaches them.</p>
      {:else}
        <ol class="divide-y-2 border-2">
          {#each calls as t, i (i)}
            <li class="space-y-2 p-4">
              <p class="flex flex-wrap items-center gap-2">
                <code class="font-mono font-bold">{t.name}</code>
                {#if t.status}<Badge variant={t.status === "error" ? "default" : "outline"}>{t.status}</Badge>{/if}
                {#if t.latency_ms !== undefined}<span class="text-sm text-muted-foreground">{t.latency_ms} ms</span>{/if}
              </p>
              {#if t.args !== undefined}<pre class={block}>{text(t.args)}</pre>{/if}
              {#if t.error !== undefined || t.result !== undefined}<pre class={block}>{t.error ?? text(t.result)}</pre>{/if}
            </li>
          {/each}
        </ol>
      {/if}

      {#if context.length}
        <h2 class="mt-8 mb-2 text-xl">Context</h2>
        <dl class="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {#each context as [k, v] (k)}
            <dt class="font-semibold">{words(k)}</dt>
            <dd class="font-mono text-[0.8125rem] leading-6 [overflow-wrap:anywhere]">{text(v)}</dd>
          {/each}
        </dl>
      {/if}
    </article>

    <aside aria-label="Triage" class="space-y-5 border-2 p-5 lg:sticky lg:top-6">
      <div class="space-y-1.5">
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
      <form class="space-y-1.5" onsubmit={(e) => { e.preventDefault(); update({ issue_url: issueUrl || null }); }}>
        <Label for="issue">{report.issue_url ? "Issue" : "Or link an issue"}</Label>
        <div class="flex gap-2">
          <Input id="issue" type="url" bind:value={issueUrl} placeholder="https://…" />
          <Button type="submit" variant="outline" disabled={issueUrl === (report.issue_url ?? "")}>Save</Button>
        </div>
        {#if report.issue_url}
          <a class="inline-flex items-center gap-1.5 underline underline-offset-4" href={report.issue_url} rel="noopener noreferrer" target="_blank">Open it <ExternalLinkIcon class="size-3.5" /></a>
        {/if}
      </form>
      <Button variant="ghost" class="w-full border-t-2 border-t-border pt-1 text-destructive" onclick={remove}><TrashIcon /> Delete report</Button>
    </aside>
  </div>
{/if}
