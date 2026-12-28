<script lang="ts">
import { route } from "../router.svelte";

const next = $derived(new URLSearchParams(route.query).get("next") || "/projects");
</script>

<div class="hello">
  <h1>Hello, this is a personal <span class="brutal-wordmark">Brutal</span> instance.</h1>
  <p>If it's yours, enter your email to receive the sign-in code.</p>
  <p><a class="button" href={`/sign-in/access?next=${encodeURIComponent(next)}`}>Enter your email</a></p>
  <p>Otherwise, visit the <a class="docs" href="https://thatsbrutal.fyi/docs"><strong>Brutal</strong> docs</a> to learn more.</p>
</div>
