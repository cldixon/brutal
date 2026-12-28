<script lang="ts">
import { route } from "../router.svelte";

const next = $derived(new URLSearchParams(route.query).get("next") || "/projects");
</script>

<h1>Sign in</h1>
<p>This Brutal instance belongs to whoever set it up. If that's you, Cloudflare Access emails you a one-time PIN.</p>
<p><a class="button" href={`/sign-in/access?next=${encodeURIComponent(next)}`}>Sign in as the owner</a></p>
