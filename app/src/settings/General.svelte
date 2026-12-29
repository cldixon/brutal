<script lang="ts">
import Copy from "$lib/components/Copy.svelte";
import Row from "$lib/components/Row.svelte";
import { Button } from "$lib/components/ui/button/index.js";
import type { Me, Update } from "../api";

let { me, update, signOut }: { me: Me; update: Update | null; signOut: () => void } = $props();
</script>

<div class="divide-y">
  <Row title="Address" about="Where this instance runs."><Copy text={location.origin} label="Copy the address" /></Row>
  <Row title="Version" about={update?.latest && !update.available ? "Up to date." : "The Brutal release this instance runs."}>
    {me.version}
    {#if !update?.available}
      <Button variant="outline" href="https://github.com/cldixon/brutal/releases" target="_blank" rel="noopener noreferrer">Releases</Button>
    {/if}
  </Row>
  {#if update?.available}
    <Row
      title="{update.latest} is available"
      about={update.pull_requests
        ? "Merge Dependabot's pull request. By hand: bun run update."
        : "Run this in the instance's folder."}
    >
      {#if update.notes}<Button variant="outline" href={update.notes} target="_blank" rel="noopener noreferrer">Release notes</Button>{/if}
      {#if update.pull_requests}
        <Button href={update.pull_requests} target="_blank" rel="noopener noreferrer">Update</Button>
      {:else}
        <Copy text="bun run update" label="Copy the command" />
      {/if}
    </Row>
  {/if}
  <Row title="Owner" about="The only person who can sign in."><span class="[overflow-wrap:anywhere]">{me.email}</span></Row>
  <Row title="Session" about="Sign out of this browser."><Button variant="outline" onclick={signOut}>Sign out</Button></Row>
</div>
