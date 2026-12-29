<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import AccessList from "../AccessList.svelte";
import { api, type KeyInfo, message, type Project } from "../api";
import Copy from "../Copy.svelte";

let { project }: { project: Project } = $props();

const KIND_NAMES = { ingest: "Ingest: files reports", read: "Read: also reads and triages" };
let kind = $state<KeyInfo["kind"]>("ingest");
let name = $state("");
let made = $state<{ name: string; kind: string; secret: string } | null>(null);
let error = $state("");
let list = $state<ReturnType<typeof AccessList>>();

async function create(event: SubmitEvent) {
  event.preventDefault();
  error = "";
  try {
    const r = await api<{ key: KeyInfo; secret: string }>(`/projects/${project.id}/keys`, {
      method: "POST",
      body: { kind, name },
    });
    made = { name: r.key.name, kind: r.key.kind, secret: r.secret };
    name = "";
    await list?.load();
  } catch (e) {
    error = message(e);
  }
}
</script>

<h2 class="text-2xl">Keys and apps</h2>
<p class="mt-2 mb-4 text-muted-foreground">Give an ingest key to the agent using your tools. Keep read keys for yourself, scripts and your coding agent.</p>
<AccessList projectId={project.id} bind:this={list} />

<h2 class="mt-10 text-2xl">New key</h2>
{#if made}
  <div class="mt-4 space-y-3">
    <p role="status">Your new {made.kind} key, <strong>{made.name}</strong>. Copy it now: it isn't shown again.</p>
    <Copy text={made.secret} label="Copy the key" />
    <Button variant="outline" onclick={() => (made = null)}>Done</Button>
  </div>
{:else}
  <form class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" onsubmit={create}>
    <div class="space-y-1.5">
      <Label for="key-kind">It can</Label>
      <Select.Root type="single" bind:value={kind}>
        <Select.Trigger id="key-kind" class="w-full sm:w-64">{KIND_NAMES[kind]}</Select.Trigger>
        <Select.Content>
          <Select.Item value="ingest" label={KIND_NAMES.ingest} />
          <Select.Item value="read" label={KIND_NAMES.read} />
        </Select.Content>
      </Select.Root>
    </div>
    <div class="flex-1 space-y-1.5">
      <Label for="key-name">Name</Label>
      <Input id="key-name" bind:value={name} placeholder="Staging agent" maxlength={80} required autocomplete="off" />
    </div>
    <Button type="submit">Make key</Button>
  </form>
{/if}
{#if error}<p class="mt-3 font-semibold text-destructive" role="alert">{error}</p>{/if}
