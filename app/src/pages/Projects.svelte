<script lang="ts">
import ArrowRightIcon from "@lucide/svelte/icons/arrow-right";
import PlusIcon from "@lucide/svelte/icons/plus";
import { Button } from "$lib/components/ui/button/index.js";
import * as Dialog from "$lib/components/ui/dialog/index.js";
import { api, date, message, type Project } from "../api";
import FirstProject from "../project/FirstProject.svelte";
import NameForm from "../project/NameForm.svelte";

let projects = $state<Project[] | null>(null);
let creating = $state(false);
let error = $state("");

api<{ projects: Project[] }>("/projects")
  .then((r) => (projects = r.projects))
  .catch((e) => (error = message(e)));
</script>

{#if error}<p class="font-semibold text-destructive" role="alert">{error}</p>{/if}
{#if projects?.length === 0}
  <FirstProject />
{:else if projects}
  <div class="flex items-center justify-between gap-4">
    <h1 class="text-4xl">Projects</h1>
    <Button size="lg" onclick={() => (creating = true)}><PlusIcon /> New project</Button>
  </div>
  <ul class="mt-6 divide-y-2 border-2">
    {#each projects as p (p.id)}
      <li>
        <a href={`/projects/${p.id}`} class="group flex items-center gap-4 px-5 py-4 hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background focus-visible:outline-none">
          <span class="min-w-0 font-display text-xl [overflow-wrap:anywhere]">{p.name}</span>
          <span class="ml-auto shrink-0 text-muted-foreground group-hover:text-background group-focus-visible:text-background">{date(p.created_at)}</span>
          <ArrowRightIcon class="size-5 shrink-0" />
        </a>
      </li>
    {/each}
  </ul>
{/if}

<Dialog.Root bind:open={creating}>
  <Dialog.Content class="gap-6 p-6 sm:max-w-xl sm:p-8">
    <Dialog.Header>
      <Dialog.Title class="text-3xl">New project</Dialog.Title>
      <Dialog.Description class="text-base">Its own reports, its own keys. Next you connect an agent to it.</Dialog.Description>
    </Dialog.Header>
    <NameForm />
  </Dialog.Content>
</Dialog.Root>
