<script lang="ts">
import BookOpenIcon from "@lucide/svelte/icons/book-open";
import SettingsIcon from "@lucide/svelte/icons/settings";
import { Button } from "$lib/components/ui/button/index.js";
import { api, type Me, type Update } from "./api";
import Confirm from "./Confirm.svelte";
import ProjectPage from "./pages/Project.svelte";
import Projects from "./pages/Projects.svelte";
import ReportPage from "./pages/Report.svelte";
import SignIn from "./pages/SignIn.svelte";
import { match, navigate, route } from "./router.svelte";
import Settings from "./settings/Settings.svelte";

let me = $state<Me | null>(null);
let checked = $state(false);
let update = $state<Update | null>(null);

async function refreshMe() {
  me = await api<Me>("/me").catch(() => null);
  checked = true;
  // Only a notice: when it can't be told, nothing is said.
  if (me) update = await api<Update>("/update").catch(() => null);
}
refreshMe();

async function signOut() {
  const { logout } = await api<{ logout: string | null }>("/sign-out", { method: "POST" });
  me = null;
  // Cloudflare Access keeps a short session of its own: end that too.
  if (logout) location.assign(logout);
  else navigate("/sign-in");
}

const report = $derived(match("/projects/:project/reports/:id", route.path));
const project = $derived(
  match("/projects/:project", route.path) ?? match("/projects/:project/:tab", route.path),
);
</script>

<!-- Signed out, the sign-in page is the whole page: its wordmark is the name. -->
{#if me || route.path !== "/sign-in"}
  <header class="border-b">
    <div class="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
      <a class="brutal-wordmark text-2xl" href="/">Brutal</a>
      <nav class="flex items-center gap-1">
        <Button variant="ghost" href="https://thatsbrutal.fyi/docs" target="_blank" rel="noopener noreferrer"><BookOpenIcon /> Docs</Button>
        {#if me}
          <Button variant="ghost" onclick={() => navigate(`${route.path}${route.query}#settings`)}><SettingsIcon /> Settings
            {#if update?.available}<span class="size-2 rounded-full bg-blue-500"></span><span class="sr-only">(update available)</span>{/if}</Button>
        {:else if checked}
          <Button href="/sign-in">Sign in</Button>
        {/if}
      </nav>
    </div>
  </header>
{/if}

<main class="mx-auto max-w-6xl px-4 py-8 sm:px-6">
  {#if route.path === "/" || route.path === "/projects"}
    <Projects />
  {:else if route.path === "/sign-in"}
    <SignIn />
  {:else if report}
    <ReportPage projectId={report.project ?? ""} reportId={report.id ?? ""} />
  {:else if project}
    {#key project.project}
      <ProjectPage projectId={project.project ?? ""} tab={project.tab ?? "reports"} />
    {/key}
  {:else}
    <h1 class="text-xl font-semibold">Page not found</h1>
    <Button class="mt-4" variant="outline" href="/">Projects</Button>
  {/if}
</main>

{#if me}<Settings {me} {update} {signOut} />{/if}
<Confirm />
