<script lang="ts">
import PlusIcon from "@lucide/svelte/icons/plus";
import Empty from "$lib/components/Empty.svelte";
import { Badge } from "$lib/components/ui/badge/index.js";
import { Button } from "$lib/components/ui/button/index.js";
import * as Table from "$lib/components/ui/table/index.js";
import { ago, api, date, message, type ProjectSummary, when } from "../api";
import NewProject from "../project/NewProject.svelte";

let projects = $state<ProjectSummary[] | null>(null);
let creating = $state(false);
let error = $state("");

api<{ projects: ProjectSummary[] }>("/projects")
  .then((r) => (projects = r.projects))
  .catch((e) => (error = message(e)));
</script>

<div class="mb-4 flex h-8 items-center justify-between gap-4">
  <h1 class="text-xl font-semibold">Projects</h1>
  <Button onclick={() => (creating = true)}><PlusIcon /> New project</Button>
</div>
{#if error}<p class="mb-4 text-destructive" role="alert">{error}</p>{/if}

{#if projects}
  <div class="overflow-hidden rounded-lg border">
    {#if projects.length === 0}
      <Empty title="No projects yet" about="Create one for each agent, tool or MCP server you want feedback on.">
        <Button variant="outline" onclick={() => (creating = true)}>New project</Button>
      </Empty>
    {:else}
      <Table.Root>
        <Table.Header>
          <Table.Row class="bg-muted/50 hover:bg-muted/50">
            <Table.Head class="pl-4">Name</Table.Head>
            <Table.Head>New</Table.Head>
            <Table.Head>Reports</Table.Head>
            <Table.Head>Last report</Table.Head>
            <Table.Head class="pr-4 max-sm:hidden">Created</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each projects as p (p.id)}
            <!-- The name's link covers the row. -->
            <Table.Row class="relative h-12">
              <Table.Cell class="w-1/2 max-w-0 truncate pl-4">
                <a class="font-medium outline-none after:absolute after:inset-0 focus-visible:underline" href={`/projects/${p.id}`}>{p.name}</a>
              </Table.Cell>
              <Table.Cell>{#if p.reports?.new}<Badge>{p.reports.new}</Badge>{:else}<span class="text-muted-foreground">{p.reports ? 0 : "–"}</span>{/if}</Table.Cell>
              <Table.Cell class="tabular-nums">{p.reports?.total ?? "–"}</Table.Cell>
              <Table.Cell class="text-muted-foreground" title={p.reports?.last ? when(p.reports.last) : undefined}>{p.reports?.last ? ago(p.reports.last) : "None yet"}</Table.Cell>
              <Table.Cell class="pr-4 text-muted-foreground max-sm:hidden">{date(p.created_at)}</Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    {/if}
  </div>
{/if}

<NewProject bind:open={creating} />
