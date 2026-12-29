<script lang="ts">
import AppWindowIcon from "@lucide/svelte/icons/app-window";
import KeyRoundIcon from "@lucide/svelte/icons/key-round";
import PaletteIcon from "@lucide/svelte/icons/palette";
import SearchIcon from "@lucide/svelte/icons/search";
import SlidersIcon from "@lucide/svelte/icons/sliders-horizontal";
import { BitsConfig } from "bits-ui";
import BrandIcon from "$lib/components/BrandIcon.svelte";
import * as Dialog from "$lib/components/ui/dialog/index.js";
import { Input } from "$lib/components/ui/input/index.js";
import Apps from "../access/Apps.svelte";
import Keys from "../access/Keys.svelte";
import { api, type Me, message, type Project, type Update } from "../api";
import { navigate, route } from "../router.svelte";
import Appearance from "./Appearance.svelte";
import General from "./General.svelte";
import Provider from "./Provider.svelte";

/**
 * The owner's settings: a dialog over any page, opened from the header or by its address
 * (#settings/github), so a link or a return from GitHub lands on the right section. A new section
 * is an entry in GROUPS (`find` holds the words it can be searched by) and its content below.
 */
let { me, update, signOut }: { me: Me; update: Update | null; signOut: () => void } = $props();

const GROUPS = [
  {
    name: "Instance",
    sections: [
      {
        id: "general",
        name: "General",
        find: "address version update release owner email sign out",
      },
      { id: "appearance", name: "Appearance", find: "theme light dark system" },
    ],
  },
  {
    name: "Access",
    sections: [
      { id: "keys", name: "API keys", find: "ingest read token secret revoke" },
      { id: "apps", name: "Connected apps", find: "claude oauth connector mcp disconnect" },
    ],
  },
  {
    name: "Integrations",
    sections: [
      { id: "github", name: "GitHub", find: "issues repositories connect" },
      { id: "linear", name: "Linear", find: "issues teams connect" },
    ],
  },
] as const;
type Section = (typeof GROUPS)[number]["sections"][number];
const SECTIONS: Section[] = GROUPS.flatMap((g) => [...g.sections]);

const wanted = $derived(route.hash.match(/^#settings(?:\/([\w-]+))?$/));

// The section stays put while the dialog closes.
let section = $state<Section>(GROUPS[0].sections[0]);
$effect.pre(() => {
  if (wanted) section = SECTIONS.find((s) => s.id === wanted[1]) ?? GROUPS[0].sections[0];
});

let search = $state("");
const found = $derived.by(() => {
  const q = search.trim().toLowerCase();
  return GROUPS.map((g) => ({
    name: g.name,
    sections: g.sections.filter((s) => `${g.name} ${s.name} ${s.find}`.toLowerCase().includes(q)),
  })).filter((g) => g.sections.length);
});

const to = (id: string) => `${route.path}${route.query}#settings/${id}`;
const go = (id: string) => navigate(to(id), true);

function close() {
  search = "";
  // ?integration= is how GitHub and Linear hand back; it has been read by now.
  const q = new URLSearchParams(route.query);
  q.delete("integration");
  navigate(`${route.path}${q.size ? `?${q}` : ""}`, true);
}

let projects = $state<Project[] | null>(null);
let error = $state("");
$effect(() => {
  if (!wanted) return;
  api<{ projects: Project[] }>("/projects")
    .then((r) => (projects = r.projects))
    .catch((e) => (error = message(e)));
});
</script>

<!-- Dark in either theme, and so is what it opens (index.html). -->
<BitsConfig defaultPortalTo="#dark-layer">
<Dialog.Root bind:open={() => wanted !== null, (v) => { if (!v) close(); }}>
  <Dialog.Content class="flex h-[min(42rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl sm:flex-row">
    <div class="shrink-0 border-b bg-muted/40 p-3 sm:w-56 sm:border-r sm:border-b-0">
      <Dialog.Title class="mb-3 px-2 pt-1">Settings</Dialog.Title>
      <Dialog.Description class="sr-only">Manage this Brutal instance.</Dialog.Description>
      <div class="relative max-sm:hidden">
        <SearchIcon class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          bind:value={search}
          placeholder="Search"
          aria-label="Search settings"
          class="bg-background pl-8"
          onkeydown={(e) => { const first = found[0]?.sections[0]; if (e.key === "Enter" && first) go(first.id); }}
        />
      </div>
      <nav aria-label="Settings" class="flex gap-1 overflow-x-auto sm:mt-3 sm:block sm:space-y-4">
        {#each found as g (g.name)}
          <div class="max-sm:contents">
            <p class="mb-1 px-2 text-xs text-muted-foreground max-sm:hidden">{g.name}</p>
            <ul class="max-sm:flex max-sm:gap-1 sm:space-y-0.5">
              {#each g.sections as s (s.id)}
                <!-- On a phone the sections are a strip: keep the current one in sight. -->
                <li {@attach (li) => { if (s.id === section.id) li.scrollIntoView({ block: "nearest", inline: "nearest" }); }}>
                  <a
                    href={to(s.id)}
                    onclick={(e) => { e.preventDefault(); go(s.id); }}
                    aria-current={s.id === section.id ? "page" : undefined}
                    class="flex h-8 items-center gap-2 rounded-md px-2 whitespace-nowrap outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-foreground/8 aria-[current=page]:font-medium"
                  >
                    {#if s.id === "github" || s.id === "linear"}<BrandIcon name={s.id} />
                    {:else if s.id === "keys"}<KeyRoundIcon class="size-4" />
                    {:else if s.id === "apps"}<AppWindowIcon class="size-4" />
                    {:else if s.id === "appearance"}<PaletteIcon class="size-4" />
                    {:else}<SlidersIcon class="size-4" />{/if}
                    {s.name}
                  </a>
                </li>
              {/each}
            </ul>
          </div>
        {:else}
          <p class="px-2 text-muted-foreground">Nothing matches.</p>
        {/each}
      </nav>
    </div>
    <div class="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-6">
      <h2 class="mb-4 text-lg font-semibold">{section.name}</h2>
      {#if error}<p class="text-destructive" role="alert">{error}</p>{/if}
      {#if section.id === "general"}
        <General {me} {update} {signOut} />
      {:else if section.id === "appearance"}
        <Appearance />
      {:else if section.id === "keys"}
        {#if projects}<Keys {projects} heading={false} />{/if}
      {:else if section.id === "apps"}
        {#if projects}<Apps {projects} heading={false} />{/if}
      {:else}
        <p class="-mt-3 mb-4 text-muted-foreground">Create {section.name} issues from reports.</p>
        {#key section.id}<Provider id={section.id} />{/key}
      {/if}
    </div>
  </Dialog.Content>
</Dialog.Root>
</BitsConfig>
