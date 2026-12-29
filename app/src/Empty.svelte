<script lang="ts">
import type { Snippet } from "svelte";

/** Where a list would be: what goes there, and the way to the first one. */
let { title, about, children }: { title: string; about: string; children?: Snippet } = $props();
</script>

<div class="flex flex-col items-center px-6 py-14 text-center">
  <p class="font-medium">{title}</p>
  <p class="mt-1 max-w-sm text-muted-foreground">{about}</p>
  {#if children}<div class="mt-4">{@render children()}</div>{/if}
</div>
