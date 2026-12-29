<script lang="ts">
import AccessList from "../AccessList.svelte";
import { api, message, type Project } from "../api";

let projects = $state<Project[] | null>(null);
let error = $state("");

api<{ projects: Project[] }>("/projects")
  .then((r) => (projects = r.projects))
  .catch((e) => (error = message(e)));
</script>

{#if error}<p class="font-semibold text-destructive" role="alert">{error}</p>{/if}
{#if projects?.length === 0}
  <p class="border-2 border-dashed px-4 py-3 text-muted-foreground">Nothing can: there are no projects yet.</p>
{/if}
<div class="space-y-8">
  {#each projects ?? [] as p (p.id)}
    <section>
      <div class="mb-2 flex items-baseline justify-between gap-3">
        <h3 class="text-lg">{p.name}</h3>
        <a class="underline underline-offset-4" href={`/projects/${p.id}/access`}>Add a key</a>
      </div>
      <AccessList projectId={p.id} />
    </section>
  {/each}
</div>
