<script lang="ts">
import ArrowRightIcon from "@lucide/svelte/icons/arrow-right";
import { Button } from "$lib/components/ui/button/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import { api, message, type Project } from "../api";
import { navigate } from "../router.svelte";

/** Names a project, makes it, and goes on to connecting an agent to it. */
let { big = false }: { big?: boolean } = $props();
const id = $props.id();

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

<form onsubmit={create}>
  <Label for={id} class="text-base font-semibold">What are you building?</Label>
  <div class="mt-2 flex flex-col gap-3 sm:flex-row">
    <Input
      {id}
      bind:value={name}
      placeholder="Parts search MCP"
      maxlength={80}
      required
      autocomplete="off"
      aria-describedby={`${id}-hint`}
      class={big ? "h-13 text-lg" : "h-11 text-base"}
    />
    <Button type="submit" disabled={busy || !name.trim()} class={big ? "h-13 px-6 text-base" : "h-11 px-5 text-base"}>
      {busy ? "Creating…" : "Create project"} <ArrowRightIcon />
    </Button>
  </div>
  <p id={`${id}-hint`} class="mt-2 text-muted-foreground">The agent, tool or MCP server you want feedback on.</p>
  {#if error}<p class="mt-2 font-semibold text-destructive" role="alert">{error}</p>{/if}
</form>
