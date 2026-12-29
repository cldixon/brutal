<script lang="ts">
import { Button } from "$lib/components/ui/button/index.js";
import { route } from "../router.svelte";

const next = $derived(new URLSearchParams(route.query).get("next") || "/projects");
</script>

<!-- One sentence, with the wordmark set into it at full size. -->
<div class="mx-auto max-w-5xl pt-[clamp(1rem,10vh,6rem)] text-xl">
  <h1 class="mb-10 font-bold leading-tight text-[clamp(1.75rem,5vw,2.75rem)]">Hello, this is a personal <span class="brutal-wordmark mt-[0.08em] block w-fit text-[clamp(3rem,19vw,13rem)]">Brutal</span> instance.</h1>
  <p class="my-4">If it's yours, enter your email to receive the sign-in code.</p>
  <Button class="h-12 px-6 text-base" href={`/sign-in/access?next=${encodeURIComponent(next)}`}>Enter your email</Button>
  <p class="my-4">Otherwise, visit the <a class="underline underline-offset-4" href="https://thatsbrutal.fyi/docs"><strong class="font-(family-name:--brutal-font-display) font-normal uppercase">Brutal</strong> docs</a> to learn more.</p>
</div>
