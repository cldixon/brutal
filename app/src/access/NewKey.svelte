<script lang="ts">
import Copy from "$lib/components/Copy.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import * as Dialog from "$lib/components/ui/dialog/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import { api, type KeyInfo, message, type Project } from "../api";

/** Makes a key and shows it once. With several projects to choose from, it asks which. */
let {
  open = $bindable(false),
  projects,
  onMade,
}: { open?: boolean; projects: Project[]; onMade: () => void } = $props();

const KINDS = {
  ingest: { name: "Ingest", does: "Files reports. For the agent using your tools." },
  read: { name: "Read", does: "Also reads and triages. For you and your coding agent." },
};
let chosen = $state("");
let kind = $state<KeyInfo["kind"]>("ingest");
let name = $state("");
let secret = $state("");
let busy = $state(false);
let error = $state("");

const project = $derived(projects.find((p) => p.id === chosen) ?? projects[0]);

// Each opening starts over; a shown key is gone once it closes.
$effect.pre(() => {
  if (open) return;
  name = secret = error = "";
});

async function create(event: SubmitEvent) {
  event.preventDefault();
  if (!project) return;
  busy = true;
  error = "";
  try {
    const r = await api<{ secret: string }>(`/projects/${project.id}/keys`, {
      method: "POST",
      body: { kind, name },
    });
    secret = r.secret;
    onMade();
  } catch (e) {
    error = message(e);
  } finally {
    busy = false;
  }
}
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-md">
    {#if secret}
      <Dialog.Header>
        <Dialog.Title>Copy your key</Dialog.Title>
        <Dialog.Description>It won't be shown again.</Dialog.Description>
      </Dialog.Header>
      <Copy text={secret} label="Copy the key" />
      <Dialog.Footer><Button onclick={() => (open = false)}>Done</Button></Dialog.Footer>
    {:else}
      <form onsubmit={create} class="grid gap-4">
        <Dialog.Header>
          <Dialog.Title>New key</Dialog.Title>
          <Dialog.Description>{projects.length === 1 ? `For ${project?.name}.` : "A key works for one project."}</Dialog.Description>
        </Dialog.Header>
        {#if projects.length > 1}
          <div class="grid gap-2">
            <Label for="key-project">Project</Label>
            <Select.Root type="single" value={project?.id} onValueChange={(v) => (chosen = v)}>
              <Select.Trigger id="key-project" class="w-full">{project?.name}</Select.Trigger>
              <Select.Content>
                {#each projects as p (p.id)}<Select.Item value={p.id} label={p.name} />{/each}
              </Select.Content>
            </Select.Root>
          </div>
        {/if}
        <div class="grid gap-2">
          <Label for="key-kind">Type</Label>
          <Select.Root type="single" bind:value={kind}>
            <Select.Trigger id="key-kind" class="w-full">{KINDS[kind].name}</Select.Trigger>
            <Select.Content>
              <Select.Item value="ingest" label="Ingest" />
              <Select.Item value="read" label="Read" />
            </Select.Content>
          </Select.Root>
          <p class="text-muted-foreground">{KINDS[kind].does}</p>
        </div>
        <div class="grid gap-2">
          <Label for="key-name">Name</Label>
          <Input id="key-name" bind:value={name} placeholder="Staging agent" maxlength={80} required autocomplete="off" />
          {#if error}<p class="text-destructive" role="alert">{error}</p>{/if}
        </div>
        <Dialog.Footer>
          <Button variant="outline" onclick={() => (open = false)}>Cancel</Button>
          <Button type="submit" disabled={busy || !name.trim()}>Create key</Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
