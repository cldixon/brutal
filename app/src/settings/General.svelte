<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import type { Me } from "../api";
import Copy from "../Copy.svelte";
import Row from "../Row.svelte";

let { me, signOut }: { me: Me; signOut: () => void } = $props();
</script>

<div class="divide-y">
  <Row title="Address" about="Where this instance runs."><Copy text={location.origin} label="Copy the address" /></Row>
  <Row title="Version" about="The Brutal release this instance runs.">
    {me.version}
    <Button variant="outline" href="https://github.com/cldixon/brutal/releases" target="_blank" rel="noopener noreferrer">Releases</Button>
  </Row>
  <Row title="Update" about="Run this in the instance's folder."><Copy text="bun run update" label="Copy the command" /></Row>
  <Row title="Owner" about="The only person who can sign in."><span class="[overflow-wrap:anywhere]">{me.email}</span></Row>
  <Row title="Session" about="Sign out of this browser."><Button variant="outline" onclick={signOut}>Sign out</Button></Row>
</div>
