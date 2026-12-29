<script lang="ts">
import Empty from "$lib/components/Empty.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import * as Table from "$lib/components/ui/table/index.js";
import { date, message, type Project } from "../api";
import { disconnectApp, loadApps, type ProjectApp } from "./access";

/** The apps connected over OAuth to one project, or to all of them. */
let { projects, heading = true }: { projects: Project[]; heading?: boolean } = $props();

let apps = $state<ProjectApp[] | null>(null);
let error = $state("");

const load = () =>
  loadApps(projects)
    .then((a) => (apps = a))
    .catch((e) => (error = message(e)));
$effect(() => {
  load();
});

async function disconnect(app: ProjectApp) {
  error = "";
  try {
    if (await disconnectApp(app)) await load();
  } catch (e) {
    error = message(e);
  }
}
</script>

<div class="mb-3">
  {#if heading}<h2 class="font-medium">Connected apps</h2>{/if}
  <p class="text-muted-foreground">Apps you signed in to a project, such as Claude.</p>
</div>
{#if error}<p class="mb-3 text-destructive" role="alert">{error}</p>{/if}
{#if apps}
  <div class="overflow-hidden rounded-lg border">
    {#if apps.length === 0}
      <Empty title="No connected apps" about="An app shows up here once you approve its connection." />
    {:else}
      <Table.Root>
        <Table.Header>
          <Table.Row class="bg-muted/50 hover:bg-muted/50">
            <Table.Head class="pl-4">App</Table.Head>
            {#if projects.length > 1}<Table.Head>Project</Table.Head>{/if}
            <Table.Head>Access</Table.Head>
            <Table.Head class="max-sm:hidden">Connected</Table.Head>
            <Table.Head class="pr-4"><span class="sr-only">Actions</span></Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each apps as a (a.id)}
            <Table.Row>
              <Table.Cell class="max-w-40 truncate pl-4 font-medium">{a.client}</Table.Cell>
              {#if projects.length > 1}<Table.Cell class="max-w-40 truncate">{a.project.name}</Table.Cell>{/if}
              <Table.Cell>{a.access === "triage" ? "Review" : "Feedback"}</Table.Cell>
              <Table.Cell class="text-muted-foreground max-sm:hidden">{date(a.created_at)}</Table.Cell>
              <Table.Cell class="pr-2 text-right"><Button variant="ghost" size="sm" onclick={() => disconnect(a)} aria-label={`Disconnect ${a.client}`}>Disconnect</Button></Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    {/if}
  </div>
{/if}
