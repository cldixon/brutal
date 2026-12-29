<script lang="ts">
import { IMPACTS, KINDS, STATUSES } from "@brutal-ai/schema/constants";
import { Badge } from "$lib/components/ui/badge/index.js";
import { Button } from "$lib/components/ui/button/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import { api, message, type Project, type Report, when, words } from "../api";
import { navigate, route } from "../router.svelte";
import StatusBadge from "./StatusBadge.svelte";

let { project }: { project: Project } = $props();

let reports = $state<Report[] | null>(null);
let next = $state<string | null>(null);
let error = $state("");

const FILTERS = [
  { name: "kind", values: KINDS },
  { name: "status", values: STATUSES },
  { name: "impact", values: IMPACTS },
] as const;
const ANY = "any";

const filters = $derived.by(() => {
  const given = new URLSearchParams(route.query);
  const q = new URLSearchParams();
  for (const name of ["kind", "status", "impact", "before"]) {
    const value = given.get(name);
    if (value) q.set(name, value);
  }
  return q;
});
const query = $derived(filters.toString());

$effect(() => {
  const asked = query;
  reports = null;
  error = "";
  api<{ reports: Report[]; next: string | null }>(`/projects/${project.id}/reports?${asked}`)
    .then((r) => {
      if (asked !== query) return;
      reports = r.reports;
      next = r.next;
    })
    .catch((e) => (error = message(e)));
});

const at = (change: Record<string, string | null>) => {
  const q = new URLSearchParams(filters);
  q.delete("before");
  for (const [k, v] of Object.entries(change)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  return `/projects/${project.id}${q.size ? `?${q}` : ""}`;
};
</script>

{#if reports?.length === 0 && filters.size === 0}
  <div class="border-2 border-dashed px-6 py-12 text-center">
    <h2 class="text-2xl">No complaints. Suspicious.</h2>
    <p class="mt-2 mb-5 text-muted-foreground">Nothing has been reported yet. Is an agent connected?</p>
    <Button size="lg" href={`/projects/${project.id}/connect`}>Connect an agent</Button>
  </div>
{:else}
  <div class="flex flex-wrap items-center gap-2">
    {#each FILTERS as f (f.name)}
      {@const value = filters.get(f.name) ?? ANY}
      <Select.Root type="single" {value} onValueChange={(v) => navigate(at({ [f.name]: v === ANY ? null : v }), true)}>
        <Select.Trigger aria-label={`Filter by ${f.name}`}>{value === ANY ? `Any ${f.name}` : words(value)}</Select.Trigger>
        <Select.Content>
          <Select.Item value={ANY} label={`Any ${f.name}`} />
          {#each f.values as v (v)}<Select.Item value={v} label={words(v)} />{/each}
        </Select.Content>
      </Select.Root>
    {/each}
    {#if filters.size}<Button variant="ghost" href={`/projects/${project.id}`}>Clear</Button>{/if}
  </div>

  {#if reports?.length === 0}
    <p class="mt-4 border-2 border-dashed px-4 py-3 text-muted-foreground">No reports match.</p>
  {:else if reports}
    <ul class="mt-4 divide-y-2 border-2">
      {#each reports as r (r.id)}
        <li>
          <a href={`/projects/${project.id}/reports/${r.id}`} class="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-4">
            <div class="min-w-0 flex-1 basis-72">
              <p class="font-bold [overflow-wrap:anywhere]">{r.title}</p>
              <p class="mt-0.5 text-sm text-muted-foreground">
                {#if r.tool_name}<code class="mr-1.5 font-mono text-foreground">{r.tool_name}</code>{/if}{[r.kind, r.impact].filter((v) => v != null).map(words).join(" · ")} · {when(r.created_at)}
              </p>
            </div>
            <StatusBadge status={r.status} />
          </a>
        </li>
      {/each}
    </ul>
    {#if next || filters.has("before")}
      <div class="mt-4 flex gap-2">
        {#if filters.has("before")}<Button variant="outline" href={at({})}>Newest</Button>{/if}
        {#if next}<Button variant="outline" href={at({ before: next })}>Older</Button>{/if}
      </div>
    {/if}
  {/if}
{/if}
{#if error}<p class="mt-4 font-semibold text-destructive" role="alert">{error}</p>{/if}
