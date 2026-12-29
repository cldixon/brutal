<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import { api, message, type Project } from "../api";
import { confirm } from "../confirm.svelte";

let { project }: { project: Project } = $props();

let kept = $state<number | null>(null);
let input = $state<number | null>(null);
let loaded = $state(false);
let saved = $state(false);
let error = $state("");

$effect(() => {
  api<{ days: number | null }>(`/projects/${project.id}/retention`)
    .then((r) => {
      kept = input = r.days;
      loaded = true;
    })
    .catch((e) => (error = message(e)));
});

async function save(event: SubmitEvent) {
  event.preventDefault();
  error = "";
  saved = false;
  const days = typeof input === "number" ? input : null;
  if (days !== null && (kept === null || days < kept)) {
    const yes = await confirm({
      title: `Delete reports older than ${days} ${days === 1 ? "day" : "days"}?`,
      text: "Now, and once a day from now on. Deleted reports can't be brought back.",
      action: "Delete and save",
    });
    if (!yes) return;
  }
  try {
    const r = await api<{ days: number | null }>(`/projects/${project.id}/retention`, {
      method: "PUT",
      body: { days },
    });
    kept = r.days;
    saved = true;
  } catch (e) {
    error = message(e);
  }
}
</script>

<h2 class="text-2xl">Keep reports for</h2>
<p class="mt-2 mb-4 text-muted-foreground">Older reports are deleted once a day. Leave it empty to keep them until you delete them.</p>
<form class="flex flex-wrap items-center gap-3" onsubmit={save}>
  <Label for="retention" class="sr-only">Days to keep reports</Label>
  <Input id="retention" type="number" min={1} max={3650} step={1} bind:value={input} placeholder="Forever" class="w-32" disabled={!loaded} oninput={() => (saved = false)} />
  <span>days</span>
  <Button type="submit" disabled={!loaded}>Save</Button>
  {#if saved}<span class="font-semibold" role="status">Saved.</span>{/if}
</form>
{#if error}<p class="mt-3 font-semibold text-destructive" role="alert">{error}</p>{/if}
