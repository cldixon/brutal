<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { api, message, type Project } from "../api";
import { confirm } from "../confirm.svelte";

let { project }: { project: Project } = $props();

let kept = $state<number | null>(null);
let input = $state<number | null>(null);
let loaded = $state(false);
let error = $state("");

const days = $derived(typeof input === "number" ? input : null);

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
  if (days !== null && (kept === null || days < kept)) {
    const yes = await confirm({
      title: `Delete reports older than ${days} ${days === 1 ? "day" : "days"}?`,
      text: "This happens now, and once a day from then on. It can't be undone.",
      action: "Delete and save",
    });
    if (!yes) return;
  }
  try {
    const r = await api<{ days: number | null }>(`/projects/${project.id}/retention`, {
      method: "PUT",
      body: { days },
    });
    kept = input = r.days;
  } catch (e) {
    error = message(e);
  }
}
</script>

<form class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3" onsubmit={save}>
  <div class="min-w-0 flex-1 basis-56">
    <label for="retention" class="font-medium">Keep reports for</label>
    <p class="text-muted-foreground">Older reports are deleted daily. Leave empty to keep them all.</p>
  </div>
  <div class="flex items-center gap-2">
    <Input id="retention" type="number" min={1} max={3650} step={1} bind:value={input} placeholder="Forever" class="w-24" disabled={!loaded} />
    <span class="text-muted-foreground">days</span>
    <Button type="submit" variant="outline" disabled={!loaded || days === kept}>Save</Button>
  </div>
  {#if error}<p class="w-full text-destructive" role="alert">{error}</p>{/if}
</form>
