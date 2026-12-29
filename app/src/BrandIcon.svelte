<script lang="ts">
import { siClaude, siGithub, siLinear } from "simple-icons";

// Lucide has no brand marks; these are Simple Icons', in ink.
const ICONS = { claude: siClaude, github: siGithub, linear: siLinear };
let { name, class: className = "size-4" }: { name: keyof typeof ICONS; class?: string } = $props();
</script>

<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class={["shrink-0", className]}>
  <path d={ICONS[name].path} />
</svg>
