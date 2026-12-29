<script lang="ts">
import LogOutIcon from "@lucide/svelte/icons/log-out";
import { Button } from "$lib/components/ui/button/index.js";
import type { Me } from "../api";
import Copy from "../Copy.svelte";

let { me, signOut }: { me: Me; signOut: () => void } = $props();
</script>

<dl class="grid border-2 sm:grid-cols-[9rem_1fr] [&>dd]:px-4 [&>dd]:pb-3 [&>dd]:[overflow-wrap:anywhere] sm:[&>dd]:py-3 [&>dt]:px-4 [&>dt]:pt-3 [&>dt]:font-semibold sm:[&>dt]:pb-3">
  <dt>Address</dt>
  <dd>{location.origin}</dd>
  <dt class="border-t-2">Version</dt>
  <dd class="sm:border-t-2">
    {me.version} · <a class="underline underline-offset-4" href="https://github.com/cldixon/brutal/releases" rel="noopener noreferrer" target="_blank">Releases</a>
  </dd>
  <dt class="border-t-2">Owner</dt>
  <dd class="flex flex-wrap items-center justify-between gap-3 sm:border-t-2">
    {me.email}
    <Button variant="outline" size="sm" onclick={signOut}><LogOutIcon /> Sign out</Button>
  </dd>
</dl>

<h3 class="mt-8 text-lg">Update it</h3>
<p class="mt-1 mb-3 text-muted-foreground">
  In this instance's folder. It installs the latest Brutal and deploys it; your reports stay where they are.
</p>
<Copy text="bun run update" />

<h3 class="mt-8 text-lg">Everything else</h3>
<p class="mt-1 text-muted-foreground">
  Moving it to another domain, deploying on push and removing it happen in the same folder.
  <a class="text-foreground underline underline-offset-4" href="https://thatsbrutal.fyi/docs/manage" rel="noopener noreferrer" target="_blank">Look after it</a> has each command.
</p>
