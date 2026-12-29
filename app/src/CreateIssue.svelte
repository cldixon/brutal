<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import { Label } from "$lib/components/ui/label/index.js";
import * as Select from "$lib/components/ui/select/index.js";
import { api, type Report } from "./api";
import { type Integration, loadIntegrations, type ProviderInfo, type Target } from "./integrations";
import { navigate } from "./router.svelte";

let {
  projectId,
  reportId,
  onCreated,
}: { projectId: string; reportId: string; onCreated: (r: Report) => void } = $props();

let providers = $state<ProviderInfo[]>([]);
let integrations = $state<Integration[]>([]);
let integration = $state("");
let target = $state("");
let targets = $state<Target[] | null>(null);
let preferred = $state<{ integration: string; target: string } | null>(null);
let busy = $state(false);
let error = $state("");

$effect(() => {
  Promise.all([
    loadIntegrations(),
    api<{ default: typeof preferred }>(`/projects/${projectId}/issue-target`),
  ])
    .then(([r, d]) => {
      providers = r.providers;
      integrations = r.integrations;
      preferred = d.default;
      const start =
        r.integrations.find((i) => i.id === d.default?.integration) ?? r.integrations[0];
      if (start) pick(start.id);
    })
    .catch((e) => (error = (e as Error).message));
});

async function pick(id: string) {
  integration = id;
  targets = null;
  target = "";
  error = "";
  try {
    const r = await api<{ targets: Target[] }>(`/integrations/${id}/targets`);
    if (integration !== id) return;
    targets = r.targets;
    const remembered = preferred?.integration === id ? preferred.target : "";
    target = r.targets.some((t) => t.id === remembered) ? remembered : (r.targets[0]?.id ?? "");
  } catch (e) {
    error = (e as Error).message;
  }
}

async function create(event: SubmitEvent) {
  event.preventDefault();
  busy = true;
  error = "";
  try {
    const report = await api<Report>(`/projects/${projectId}/reports/${reportId}/issue`, {
      method: "POST",
      body: { integration, target },
    });
    onCreated(report);
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = false;
  }
}

const nameOf = (id: string) => providers.find((p) => p.id === id)?.name ?? id;
const current = $derived(integrations.find((i) => i.id === integration));
const install = $derived(
  current?.provider === "github" ? providers.find((p) => p.id === "github")?.install_url : null,
);
const label = (i: Integration) => `${nameOf(i.provider)} · ${i.account}`;
</script>

<form class="space-y-1.5" onsubmit={create}>
  <Label for="connection">Create an issue</Label>
  {#if integrations.length > 0}
    <Select.Root type="single" value={integration} onValueChange={pick}>
      <Select.Trigger id="connection" class="w-full">{current ? label(current) : "Pick an account"}</Select.Trigger>
      <Select.Content>
        {#each integrations as i (i.id)}<Select.Item value={i.id} label={label(i)} />{/each}
      </Select.Content>
    </Select.Root>
    {#if targets === null}
      {#if !error}<p class="text-muted-foreground">Loading…</p>{/if}
    {:else if targets.length === 0}
      <p class="text-muted-foreground">Nothing to file into.</p>
    {:else}
      <Select.Root type="single" bind:value={target}>
        <Select.Trigger class="w-full" aria-label={current?.provider === "linear" ? "Team" : "Repository"}>{targets.find((t) => t.id === target)?.name}</Select.Trigger>
        <Select.Content>
          {#each targets as t (t.id)}<Select.Item value={t.id} label={t.name} />{/each}
        </Select.Content>
      </Select.Root>
    {/if}
    <Button type="submit" class="w-full" disabled={busy || !target}>{busy ? "Creating…" : "Create issue"}</Button>
    {#if install}<a class="text-sm underline underline-offset-4" href={install} rel="noopener noreferrer" target="_blank">Install the app on more repositories</a>{/if}
  {:else if providers.length > 0}
    <Button variant="outline" class="w-full" onclick={() => navigate("#settings/integrations")}>Connect GitHub or Linear</Button>
  {/if}
  {#if error}<p class="font-semibold text-destructive" role="alert">{error}</p>{/if}
</form>
