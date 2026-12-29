<script lang="ts">
import { Badge } from "$lib/components/ui/badge/index.js";
import { Button } from "$lib/components/ui/button/index.js";
import { api, date, message } from "../api";
import BrandIcon from "../BrandIcon.svelte";
import Copy from "../Copy.svelte";
import { confirm } from "../confirm.svelte";
import { connectUrl, type Integration, loadIntegrations, type ProviderInfo } from "../integrations";
import { route } from "../router.svelte";

let providers = $state<ProviderInfo[]>([]);
let integrations = $state<Integration[]>([]);
let error = $state("");

const outcome = $derived(new URLSearchParams(route.query).get("integration"));

// Where each app is registered, and what to enter there.
const REGISTER = {
  github: {
    url: "https://github.com/settings/apps/new",
    does: "Register a GitHub App",
    needs: "Turn its webhook off, and give it one repository permission: Issues, read and write.",
    after: "Generate a client secret, and install the app on the repositories you want.",
  },
  linear: {
    url: "https://linear.app/settings/api/applications/new",
    does: "Register a Linear application",
    needs: "It needs a name and the callback URL.",
    after: "Copy its client ID and secret.",
  },
} as const;

async function load() {
  try {
    const r = await loadIntegrations();
    providers = r.providers;
    integrations = r.integrations;
  } catch (e) {
    error = message(e);
  }
}
load();

const back = () => {
  const q = new URLSearchParams(route.query);
  q.delete("integration");
  return `${route.path}${q.size ? `?${q}` : ""}#settings/integrations`;
};

async function disconnect(i: Integration, name: string) {
  const yes = await confirm({
    title: `Disconnect ${name}?`,
    text: `Brutal can no longer create issues as ${i.account}. Issues it already made stay.`,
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

{#if outcome}
  <p class="mb-4 border-2 bg-muted px-4 py-3 font-semibold" role="status">
    {outcome === "connected" ? "Connected. Reports now have a Create issue button." : "Not connected: it was cancelled."}
  </p>
{/if}
{#if error}<p class="mb-4 font-semibold text-destructive" role="alert">{error}</p>{/if}

<div class="space-y-5">
  {#each providers as p (p.id)}
    {@const mine = integrations.filter((i) => i.provider === p.id)}
    {@const how = REGISTER[p.id]}
    <section class="border-2">
      <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <BrandIcon name={p.id} class="size-5" />
        <h3 class="text-lg">{p.name}</h3>
        {#if mine.length}
          <Badge>Connected</Badge>
        {:else}
          <Badge variant="outline">{p.available ? "Ready to connect" : "Not set up"}</Badge>
        {/if}
        {#if p.available}
          <!-- target=_self: a full page load, so the router leaves it to the Worker. -->
          <Button class="ml-auto" size="sm" variant={mine.length ? "outline" : "default"} href={connectUrl(p.id, back())} target="_self">
            {mine.length ? "Connect another account" : `Connect ${p.name}`}
          </Button>
        {/if}
      </div>

      {#each mine as i (i.id)}
        <div class="flex flex-wrap items-center gap-x-3 border-t-2 px-4 py-2">
          <span class="font-semibold">{i.account}</span>
          <span class="text-muted-foreground">since {date(i.created_at)}</span>
          <Button class="ml-auto" variant="ghost" size="sm" onclick={() => disconnect(i, p.name)}>Disconnect</Button>
        </div>
      {/each}

      {#if p.available && p.install_url}
        <p class="border-t-2 px-4 py-3">
          <a class="underline underline-offset-4" href={p.install_url} rel="noopener noreferrer" target="_blank">Install the app on more repositories</a>
        </p>
      {/if}

      {#if !p.available}
        <details class="group border-t-2">
          <summary class="cursor-pointer px-4 py-3 font-semibold hover:bg-muted">
            Set it up: about five minutes, once
          </summary>
          <ol class="list-decimal space-y-4 pt-1 pr-4 pb-5 pl-9 marker:font-bold">
            <li>
              <a class="font-semibold underline underline-offset-4" href={how.url} rel="noopener noreferrer" target="_blank">{how.does}</a>
              with this callback URL. {how.needs}
              <div class="mt-2"><Copy text={p.callback_url} label="Copy the callback URL" /></div>
            </li>
            <li>{how.after}</li>
            <li>
              In this instance's folder, set what's missing. Each command asks for its value{p.missing.includes("INTEGRATIONS_KEY") ? "; the first makes its own" : ""}.
              <div class="mt-2"><Copy text={p.missing.map((s) => `bun run secrets set ${s}`).join("\n")} label="Copy the commands" /></div>
            </li>
            <li>Reload this page and press Connect {p.name}.</li>
          </ol>
        </details>
      {/if}
    </section>
  {/each}
</div>
