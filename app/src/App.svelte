<script lang="ts">
import BookOpenIcon from "@lucide/svelte/icons/book-open";
import SettingsIcon from "@lucide/svelte/icons/settings";
import { Button } from "$lib/components/ui/button/index.js";
import { api, type Me } from "./api";
import Confirm from "./Confirm.svelte";
import ProjectPage from "./pages/Project.svelte";
import Projects from "./pages/Projects.svelte";
import ReportPage from "./pages/Report.svelte";
import SignIn from "./pages/SignIn.svelte";
import { match, navigate, route } from "./router.svelte";
import Settings from "./settings/Settings.svelte";

let me = $state<Me | null>(null);
let checked = $state(false);

async function refreshMe() {
  me = await api<Me>("/me").catch(() => null);
  checked = true;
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

<div class="mx-auto max-w-5xl px-4 pt-5 pb-16 sm:px-6">
  <!-- Signed out, the sign-in page is the whole page: its wordmark is the name. -->
  {#if me || route.path !== "/sign-in"}
    <header class="flex items-center justify-between gap-4">
      <a class="brutal-wordmark text-3xl sm:text-4xl" href="/">Brutal</a>
      <nav class="flex items-center gap-1 sm:gap-2">
        <Button variant="ghost" href="https://thatsbrutal.fyi/docs">
          <BookOpenIcon class="max-sm:hidden" /> Docs
        </Button>
        {#if me}
          <Button variant="outline" onclick={() => navigate("#settings")}>
            <SettingsIcon /> Settings
          </Button>
        {:else if checked && route.path !== "/sign-in"}
          <Button href="/sign-in">Sign in</Button>
        {/if}
      </nav>
    </header>
  {/if}

  <main class="mt-10">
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
      <h1 class="text-4xl">Nothing here.</h1>
      <p class="mt-4"><a class="underline underline-offset-4" href="/">Your projects</a></p>
    {/if}
  </main>
</div>

{#if me}<Settings {me} {signOut} />{/if}
<Confirm />
