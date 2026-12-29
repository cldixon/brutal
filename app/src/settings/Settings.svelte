<script lang="ts">
import KeyRoundIcon from "@lucide/svelte/icons/key-round";
import PlugIcon from "@lucide/svelte/icons/plug";
import ServerIcon from "@lucide/svelte/icons/server";
import * as Dialog from "$lib/components/ui/dialog/index.js";
import type { Me } from "../api";
import { navigate, route } from "../router.svelte";
import AccessSection from "./AccessSection.svelte";
import InstanceSection from "./InstanceSection.svelte";
import IntegrationsSection from "./IntegrationsSection.svelte";

/**
 * The owner's settings: a panel over any page, opened from the header or by its address
 * (#settings/integrations), so a link or a return from GitHub lands on the right section.
 * A new section is one entry in SECTIONS and one component.
 */
let { me, signOut }: { me: Me; signOut: () => void } = $props();

const SECTIONS = [
  { id: "instance", name: "Instance", about: "This Brutal, and you.", icon: ServerIcon },
  {
    id: "integrations",
    name: "Integrations",
    about: "Turn a report into a GitHub or Linear issue.",
    icon: PlugIcon,
  },
  {
    id: "access",
    name: "Access",
    about: "Every key and connected app that can reach your projects.",
    icon: KeyRoundIcon,
  },
] as const;

const wanted = $derived(route.hash.match(/^#settings(?:\/([\w-]+))?$/));
const open = $derived(wanted !== null);

// The section stays put while the panel closes.
let section = $state<(typeof SECTIONS)[number]>(SECTIONS[0]);
$effect.pre(() => {
  if (wanted) section = SECTIONS.find((s) => s.id === wanted[1]) ?? SECTIONS[0];
});

function close() {
  // ?integration= is how GitHub and Linear hand back; it has been read by now.
  const q = new URLSearchParams(route.query);
  q.delete("integration");
  navigate(`${route.path}${q.size ? `?${q}` : ""}`, true);
}
</script>

<Dialog.Root bind:open={() => open, (v) => { if (!v) close(); }}>
  <Dialog.Content
    class="top-0 left-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden border-0 p-0 sm:top-1/2 sm:left-1/2 sm:h-[min(42rem,calc(100dvh-4rem))] sm:w-[calc(100%-4rem)] sm:max-w-4xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:flex-row sm:border-2"
  >
    <nav aria-label="Settings" class="shrink-0 border-b-2 bg-muted sm:w-56 sm:border-r-2 sm:border-b-0">
      <p class="px-4 pt-4 pb-3 font-display text-xl">Settings</p>
      <ul class="flex overflow-x-auto sm:block">
        {#each SECTIONS as s (s.id)}
          <li>
            <a
              href={`#settings/${s.id}`}
              onclick={(e) => { e.preventDefault(); navigate(`${route.path}${route.query}#settings/${s.id}`, true); }}
              aria-current={s.id === section.id ? "page" : undefined}
              class="flex min-h-11 items-center gap-2.5 px-4 font-semibold whitespace-nowrap hover:bg-background focus-visible:underline focus-visible:outline-none aria-[current=page]:bg-foreground aria-[current=page]:text-background"
            >
              <s.icon class="size-4" />{s.name}
            </a>
          </li>
        {/each}
      </ul>
    </nav>
    <div class="min-h-0 min-w-0 flex-1 overflow-y-auto p-5 sm:p-8">
      <Dialog.Title class="pr-8 text-2xl">{section.name}</Dialog.Title>
      <Dialog.Description class="mt-1 text-base">{section.about}</Dialog.Description>
      <div class="mt-6">
        {#if section.id === "instance"}
          <InstanceSection {me} {signOut} />
        {:else if section.id === "integrations"}
          <IntegrationsSection />
        {:else}
          <AccessSection />
        {/if}
      </div>
    </div>
  </Dialog.Content>
</Dialog.Root>
