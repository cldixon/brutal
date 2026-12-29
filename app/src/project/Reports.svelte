<script lang="ts">
import { IMPACTS, KINDS, STATUSES } from "@brutal-ai/schema/constants";
import Empty from "$lib/components/Empty.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import * as Table from "$lib/components/ui/table/index.js";
import { ago, api, message, type Project, type Report, when, words } from "../api";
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
  <div class="rounded-lg border">
    <Empty title="No reports yet" about="Reports show up here once an agent files one.">
      <Button variant="outline" href={`/projects/${project.id}/connect`}>Connect an agent</Button>
    </Empty>
  </div>
{:else}
  <div class="mb-3 flex flex-wrap items-center gap-2">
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

  {#if reports}
    <div class="overflow-hidden rounded-lg border">
      {#if reports.length === 0}
        <Empty title="No matching reports" about="Try fewer filters." />
      {:else}
        <Table.Root>
          <Table.Header>
            <Table.Row class="bg-muted/50 hover:bg-muted/50">
              <Table.Head class="pl-4">Report</Table.Head>
              <Table.Head class="max-md:hidden">Tool</Table.Head>
              <Table.Head class="max-md:hidden">Kind</Table.Head>
              <Table.Head class="max-md:hidden">Impact</Table.Head>
              <Table.Head>Status</Table.Head>
              <Table.Head class="pr-4">Filed</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each reports as r (r.id)}
              <!-- The title's link covers the row. -->
              <Table.Row class="relative h-11">
                <Table.Cell class="w-1/2 max-w-0 truncate pl-4">
                  <a class="font-medium outline-none after:absolute after:inset-0 focus-visible:underline" href={`/projects/${project.id}/reports/${r.id}`}>{r.title}</a>
                </Table.Cell>
                <Table.Cell class="max-w-40 truncate font-mono text-xs max-md:hidden">{r.tool_name ?? ""}</Table.Cell>
                <Table.Cell class="max-md:hidden">{words(r.kind)}</Table.Cell>
                <Table.Cell class="max-md:hidden">{r.impact ? words(r.impact) : ""}</Table.Cell>
                <Table.Cell><StatusBadge status={r.status} /></Table.Cell>
                <Table.Cell class="pr-4 text-muted-foreground" title={when(r.created_at)}>{ago(r.created_at)}</Table.Cell>
              </Table.Row>
            {/each}
          </Table.Body>
        </Table.Root>
      {/if}
    </div>
    {#if next || filters.has("before")}
      <div class="mt-3 flex justify-end gap-2">
        {#if filters.has("before")}<Button variant="outline" href={at({})}>Newest</Button>{/if}
        {#if next}<Button variant="outline" href={at({ before: next })}>Older</Button>{/if}
      </div>
    {/if}
  {/if}
{/if}
{#if error}<p class="mt-4 text-destructive" role="alert">{error}</p>{/if}
