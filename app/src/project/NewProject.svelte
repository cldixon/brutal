<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import * as Dialog from "$lib/components/ui/dialog/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import { api, message, type Project } from "../api";
import { navigate } from "../router.svelte";

/** Names a project, makes it, and goes on to connecting an agent to it. */
let { open = $bindable(false) }: { open?: boolean } = $props();

let name = $state("");
let busy = $state(false);
let error = $state("");

async function create(event: SubmitEvent) {
  event.preventDefault();
  busy = true;
  error = "";
  try {
    const project = await api<Project>("/projects", { method: "POST", body: { name } });
    navigate(`/projects/${project.id}/connect`);
  } catch (e) {
    error = message(e);
    busy = false;
  }
}
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-md">
    <form onsubmit={create} class="grid gap-4">
      <Dialog.Header>
        <Dialog.Title>New project</Dialog.Title>
        <Dialog.Description>One agent, tool or MCP server to collect feedback on.</Dialog.Description>
      </Dialog.Header>
      <div class="grid gap-2">
        <Label for="project-name">Name</Label>
        <Input id="project-name" bind:value={name} placeholder="Parts search MCP" maxlength={80} required autocomplete="off" />
        {#if error}<p class="text-destructive" role="alert">{error}</p>{/if}
      </div>
      <Dialog.Footer>
        <Button variant="outline" onclick={() => (open = false)}>Cancel</Button>
        <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create project"}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
