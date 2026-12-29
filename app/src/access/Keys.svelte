<script lang="ts">
import Empty from "$lib/components/Empty.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import * as Table from "$lib/components/ui/table/index.js";
import { date, message, type Project } from "../api";
import { loadKeys, type ProjectKey, revokeKey } from "./access";
import NewKey from "./NewKey.svelte";

/** The keys of one project, or of all of them. */
let { projects, heading = true }: { projects: Project[]; heading?: boolean } = $props();

let keys = $state<ProjectKey[] | null>(null);
let making = $state(false);
let error = $state("");

const load = () =>
  loadKeys(projects)
    .then((k) => (keys = k))
    .catch((e) => (error = message(e)));
$effect(() => {
  load();
});

async function revoke(key: ProjectKey) {
  error = "";
  try {
    if (await revokeKey(key)) await load();
  } catch (e) {
    error = message(e);
  }
}
</script>

<div class="mb-3 flex items-center justify-between gap-4">
  <div>
    {#if heading}<h2 class="font-medium">API keys</h2>{/if}
    <p class="text-muted-foreground">For MCP clients, the SDK and scripts.</p>
  </div>
  <Button variant="outline" disabled={projects.length === 0} onclick={() => (making = true)}>New key</Button>
</div>
{#if error}<p class="mb-3 text-destructive" role="alert">{error}</p>{/if}
{#if keys}
  <div class="overflow-hidden rounded-lg border">
    {#if keys.length === 0}
      <Empty title="No keys" about={projects.length ? "Create one to connect an agent without signing in." : "Create a project first: a key belongs to one."} />
    {:else}
      <Table.Root>
        <Table.Header>
          <Table.Row class="bg-muted/50 hover:bg-muted/50">
            <Table.Head class="pl-4">Name</Table.Head>
            {#if projects.length > 1}<Table.Head>Project</Table.Head>{/if}
            <Table.Head>Type</Table.Head>
            <Table.Head class="max-sm:hidden">Created</Table.Head>
            <Table.Head class="pr-4"><span class="sr-only">Actions</span></Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each keys as k (k.id)}
            <Table.Row>
              <Table.Cell class="max-w-40 truncate pl-4 font-medium">{k.name}</Table.Cell>
              {#if projects.length > 1}<Table.Cell class="max-w-40 truncate">{k.project.name}</Table.Cell>{/if}
              <Table.Cell>{k.kind === "read" ? "Read" : "Ingest"}</Table.Cell>
              <Table.Cell class="text-muted-foreground max-sm:hidden">{date(k.created_at)}</Table.Cell>
              <Table.Cell class="pr-2 text-right"><Button variant="ghost" size="sm" onclick={() => revoke(k)} aria-label={`Revoke ${k.name}`}>Revoke</Button></Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    {/if}
  </div>
{/if}
<NewKey bind:open={making} {projects} onMade={load} />
