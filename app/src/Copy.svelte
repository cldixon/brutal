<script lang="ts">
import CheckIcon from "@lucide/svelte/icons/check";
import CopyIcon from "@lucide/svelte/icons/copy";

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

<div class="flex items-stretch border-2 bg-muted">
  <pre class="min-w-0 flex-1 p-3 font-mono text-[0.8125rem] whitespace-pre-wrap [overflow-wrap:anywhere]" bind:this={block}>{text}</pre>
  <button
    type="button"
    onclick={copy}
    aria-label={copied ? "Copied" : label}
    class="flex w-11 shrink-0 items-center justify-center border-l-2 bg-background hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background focus-visible:outline-none"
  >
    {#if copied}<CheckIcon class="size-4" />{:else}<CopyIcon class="size-4" />{/if}
  </button>
</div>
