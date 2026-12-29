<script lang="ts">
import type { Snippet } from "svelte";

/** One setting: what it is on the left, its value or control on the right. */
let { title, about, children }: { title: string; about?: string | Snippet; children?: Snippet } =
  $props();
</script>

<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5">
  <div class="min-w-0 flex-1 basis-56">
    <p class="font-medium">{title}</p>
    {#if about}
      <p class="mt-0.5 text-muted-foreground">{#if typeof about === "string"}{about}{:else}{@render about()}{/if}</p>
    {/if}
  </div>
  {#if children}<div class="flex min-w-0 items-center gap-2 text-muted-foreground">{@render children()}</div>{/if}
</div>
