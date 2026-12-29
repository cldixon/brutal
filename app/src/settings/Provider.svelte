<script lang="ts">
import Copy from "$lib/components/Copy.svelte";
import Row from "$lib/components/Row.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import { api, date, message } from "../api";
import { confirm } from "../confirm.svelte";
import { connectUrl, type Integration, loadIntegrations, type ProviderInfo } from "../integrations";
import { route } from "../router.svelte";

/** One issue tracker: its connections, or the steps that make it available. */
let { id }: { id: ProviderInfo["id"] } = $props();

let provider = $state<ProviderInfo | null>(null);
let connections = $state<Integration[]>([]);
let error = $state("");

// Where its app is registered, and what to enter there.
const REGISTER = {
  github: {
    url: "https://github.com/settings/apps/new",
    title: "Register a GitHub App",
    about: "Turn its webhook off. Give it one repository permission: Issues, read and write.",
    after: "Then generate a client secret, and install the app on your repositories.",
  },
  linear: {
    url: "https://linear.app/settings/api/applications/new",
    title: "Register a Linear application",
    about: "Any name will do.",
    after: "Then copy its client ID and secret.",
  },
} as const;

async function load() {
  try {
    const r = await loadIntegrations();
    provider = r.providers.find((p) => p.id === id) ?? null;
    connections = r.integrations.filter((i) => i.provider === id);
  } catch (e) {
    error = message(e);
  }
}
$effect(() => {
  load();
});

const outcome = $derived(new URLSearchParams(route.query).get("integration"));
const back = () => {
  const q = new URLSearchParams(route.query);
  q.delete("integration");
  return `${route.path}${q.size ? `?${q}` : ""}#settings/${id}`;
};

async function disconnect(i: Integration) {
  const yes = await confirm({
    title: `Disconnect ${i.account}?`,
    text: `Brutal can't create ${provider?.name} issues with it any more. Existing issues stay.`,
    action: "Disconnect",
  });
  if (!yes) return;
  error = "";
  try {
    await api(`/integrations/${i.id}`, { method: "DELETE" });
    await load();
  } catch (e) {
    error = message(e);
  }
}
</script>

{#if outcome === "cancelled"}<p class="mb-2 text-muted-foreground" role="status">The connection was cancelled.</p>{/if}
{#if error}<p class="mb-2 text-destructive" role="alert">{error}</p>{/if}

{#if provider?.available}
  <div class="divide-y">
    {#each connections as i (i.id)}
      <Row title={i.account} about={`Connected ${date(i.created_at)}`}>
        <Button variant="outline" onclick={() => disconnect(i)}>Disconnect</Button>
      </Row>
    {/each}
    <Row title={connections.length ? "Another account" : "Account"} about={connections.length ? undefined : "Not connected"}>
      <!-- target=_self: a full page load, so the router leaves it to the Worker. -->
      <Button variant={connections.length ? "outline" : "default"} href={connectUrl(id, back())} target="_self">Connect</Button>
    </Row>
    {#if provider.install_url}
      <Row title="Repositories" about="Install the app on more of them.">
        <Button variant="outline" href={provider.install_url} target="_blank" rel="noopener noreferrer">Manage on GitHub</Button>
      </Row>
    {/if}
  </div>
{:else if provider}
  {@const how = REGISTER[id]}
  <div class="rounded-lg border bg-muted/50 px-4 py-3">
    <p class="font-medium">Not set up yet</p>
    <p class="mt-0.5 text-muted-foreground">Brutal connects through an app you own. You do this once.</p>
  </div>
  <ol class="mt-2 divide-y">
    <li class="py-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 flex-1 basis-56">
          <p class="font-medium">1. {how.title}</p>
          <p class="mt-0.5 text-muted-foreground">{how.about} Use this callback URL:</p>
        </div>
        <Button variant="outline" href={how.url} target="_blank" rel="noopener noreferrer">Open {provider.name}</Button>
      </div>
      <div class="mt-3"><Copy text={provider.callback_url} label="Copy the callback URL" /></div>
      <p class="mt-2 text-muted-foreground">{how.after}</p>
    </li>
    <li class="py-4">
      <p class="font-medium">2. Add its secrets</p>
      <p class="mt-0.5 mb-3 text-muted-foreground">In the instance's folder. Each command asks for its value{provider.missing.includes("INTEGRATIONS_KEY") ? "; the first makes its own" : ""}.</p>
      <Copy text={provider.missing.map((s) => `bun run secrets set ${s}`).join("\n")} label="Copy the commands" />
    </li>
    <li class="flex flex-wrap items-center justify-between gap-3 py-4">
      <p class="font-medium">3. Check again, then connect</p>
      <Button variant="outline" onclick={load}>Check again</Button>
    </li>
  </ol>
{/if}
