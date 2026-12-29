<script lang="ts">
import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
import { api, message, type Project } from "../api";
import Access from "../project/Access.svelte";
import Connect from "../project/Connect.svelte";
import Reports from "../project/Reports.svelte";
import Retention from "../project/Retention.svelte";

let { projectId, tab }: { projectId: string; tab: string } = $props();

let project = $state<Project | null>(null);
let error = $state("");

const TABS = [
  { id: "reports", name: "Reports" },
  { id: "connect", name: "Connect" },
  { id: "access", name: "Keys" },
  { id: "retention", name: "Retention" },
];

$effect(() => {
  api<{ project: Project }>(`/projects/${projectId}`)
    .then((r) => (project = r.project))
    .catch((e) => (error = message(e)));
});
</script>

<a href="/" class="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"><ArrowLeftIcon class="size-4" /> Projects</a>
{#if project}
  <h1 class="mt-2 text-4xl [overflow-wrap:anywhere]">{project.name}</h1>
  <!-- Links, not a tab widget: each has an address of its own. -->
  <nav aria-label="Project" class="mt-6 mb-8 flex overflow-x-auto border-b-2">
    {#each TABS as t (t.id)}
      <a
        href={`/projects/${projectId}${t.id === "reports" ? "" : `/${t.id}`}`}
        aria-current={t.id === tab ? "page" : undefined}
        class="flex min-h-11 items-center px-4 font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-4 aria-[current=page]:bg-foreground aria-[current=page]:text-background aria-[current=page]:focus-visible:outline-background"
      >{t.name}</a>
    {/each}
  </nav>
  {#if tab === "connect"}
    <Connect {project} />
  {:else if tab === "access"}
    <Access {project} />
  {:else if tab === "retention"}
    <Retention {project} />
  {:else}
    <Reports {project} />
  {/if}
{/if}
{#if error}<p class="mt-4 font-semibold text-destructive" role="alert">{error}</p>{/if}
