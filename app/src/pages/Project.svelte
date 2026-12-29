<script lang="ts">
import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
import Apps from "../access/Apps.svelte";
import Keys from "../access/Keys.svelte";
import { api, message, type Project } from "../api";
import Connect from "../project/Connect.svelte";
import Reports from "../project/Reports.svelte";
import Retention from "../project/Retention.svelte";

let { projectId, tab }: { projectId: string; tab: string } = $props();

let project = $state<Project | null>(null);
let error = $state("");

const TABS = [
  { id: "reports", name: "Reports" },
  { id: "connect", name: "Connect" },
  { id: "settings", name: "Settings" },
];

$effect(() => {
  api<{ project: Project }>(`/projects/${projectId}`)
    .then((r) => (project = r.project))
    .catch((e) => (error = message(e)));
});
</script>

{#if error}<p class="text-destructive" role="alert">{error}</p>{/if}
{#if project}
  <h1 class="flex min-w-0 items-center gap-1.5 text-xl font-semibold">
    <a href="/" class="font-normal text-muted-foreground hover:text-foreground">Projects</a>
    <ChevronRightIcon class="size-4 shrink-0 text-muted-foreground" />
    <span class="truncate">{project.name}</span>
  </h1>
  <!-- Links, not a tab widget: each has an address of its own. -->
  <nav aria-label="Project" class="mt-3 mb-6 flex gap-5 border-b">
    {#each TABS as t (t.id)}
      <a
        href={`/projects/${projectId}${t.id === "reports" ? "" : `/${t.id}`}`}
        aria-current={t.id === tab ? "page" : undefined}
        class="-mb-px border-b-2 border-transparent py-2 text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
      >{t.name}</a>
    {/each}
  </nav>
  {#if tab === "connect"}
    <Connect {project} />
  {:else if tab === "settings"}
    <div class="max-w-3xl space-y-10">
      <Retention {project} />
      <Keys projects={[project]} />
      <Apps projects={[project]} />
    </div>
  {:else}
    <Reports {project} />
  {/if}
{/if}
