<script lang="ts">
import { Badge } from "$lib/components/ui/badge/index.js";
import { Button } from "$lib/components/ui/button/index.js";
import { api, type Connection, date, type KeyInfo, message } from "./api";
import { confirm } from "./confirm.svelte";

/** What can reach one project: its keys and the apps connected to it, each with its way out. */
let { projectId }: { projectId: string } = $props();

let keys = $state<KeyInfo[]>([]);
let apps = $state<Connection[]>([]);
let loaded = $state(false);
let error = $state("");

export async function load() {
  try {
    const [k, c] = await Promise.all([
      api<{ keys: KeyInfo[] }>(`/projects/${projectId}`),
      api<{ connections: Connection[] }>(`/projects/${projectId}/connections`),
    ]);
    keys = k.keys;
    apps = c.connections;
    loaded = true;
  } catch (e) {
    error = message(e);
  }
}
$effect(() => {
  load();
});

const rows = $derived([
  ...apps.map((a) => ({
    id: a.id,
    name: a.client,
    what: "App",
    may: a.access === "triage" ? "reads and triages" : "files reports",
    since: a.created_at,
    action: "Disconnect",
    text: "It loses access to this project at once.",
    path: `connections/${a.id}`,
  })),
  ...keys.map((k) => ({
    id: k.id,
    name: k.name,
    what: "Key",
    may: k.kind === "read" ? "reads, triages and files" : "files reports",
    since: k.created_at,
    action: "Revoke",
    text: "Anything using it stops working at once.",
    path: `keys/${k.id}`,
  })),
]);

async function remove(row: (typeof rows)[number]) {
  const { action, text } = row;
  if (!(await confirm({ title: `${action} “${row.name}”?`, text, action }))) return;
  error = "";
  try {
    await api(`/projects/${projectId}/${row.path}`, { method: "DELETE" });
    await load();
  } catch (e) {
    error = message(e);
  }
}
</script>

{#if error}<p class="font-semibold text-destructive" role="alert">{error}</p>{/if}
{#if loaded && rows.length === 0}
  <p class="border-2 border-dashed px-4 py-3 text-muted-foreground">No keys or apps yet.</p>
{:else if rows.length}
  <ul class="divide-y-2 border-2">
    {#each rows as row (row.id)}
      <li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <Badge variant={row.what === "App" ? "default" : "outline"}>{row.what}</Badge>
        <span class="font-semibold [overflow-wrap:anywhere]">{row.name}</span>
        <span class="text-muted-foreground">{row.may} · since {date(row.since)}</span>
        <Button class="ml-auto" variant="ghost" size="sm" onclick={() => remove(row)}>{row.action}</Button>
      </li>
    {/each}
  </ul>
{/if}
