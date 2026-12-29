<script lang="ts">
import { BRAND_ICONS } from "../../brand-icons";

let { name, class: className = "size-4" }: { name: keyof typeof BRAND_ICONS; class?: string } =
  $props();
</script>

<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class={["shrink-0", className]}>
  <path d={BRAND_ICONS[name]} />
</svg>
