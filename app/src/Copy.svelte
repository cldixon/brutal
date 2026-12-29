<script lang="ts">
import CheckIcon from "@lucide/svelte/icons/check";
import CopyIcon from "@lucide/svelte/icons/copy";
import { Button } from "$lib/components/ui/button/index.js";

/** Text to paste somewhere else, with a button that copies it. */
let { text, label = "Copy" }: { text: string; label?: string } = $props();

let copied = $state(false);
let block = $state<HTMLElement>();

async function copy() {
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  } catch {
    // No clipboard access: select it, so the person can.
    if (block) getSelection()?.selectAllChildren(block);
  }
}
</script>

<div class="flex min-w-0 items-start gap-1 rounded-lg border bg-muted/50 p-1">
  <pre class="min-w-0 flex-1 px-2 py-1 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]" bind:this={block}>{text}</pre>
  <Button variant="ghost" size="icon-sm" onclick={copy} aria-label={copied ? "Copied" : label}>
    {#if copied}<CheckIcon />{:else}<CopyIcon />{/if}
  </Button>
</div>
