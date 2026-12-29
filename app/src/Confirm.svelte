<script lang="ts">
import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
import { answer, asking, type Question } from "./confirm.svelte";
import { route } from "./router.svelte";

// The words stay while the dialog fades out.
let last = $state<Question | null>(null);
$effect.pre(() => {
  if (asking.question) last = asking.question;
});
</script>

<AlertDialog.Root bind:open={() => asking.question !== null, (open) => { if (!open) answer(false); }}>
  <!-- Over Settings it is dark too. -->
  <AlertDialog.Content portalProps={{ to: route.hash.startsWith("#settings") ? "#dark-layer" : "body" }}>
    <AlertDialog.Header>
      <AlertDialog.Title>{last?.title}</AlertDialog.Title>
      <AlertDialog.Description>{last?.text}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => answer(true)}>{last?.action}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
