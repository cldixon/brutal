<script lang="ts">
import { api } from "./api";
import ProjectPage from "./pages/Project.svelte";
import Projects from "./pages/Projects.svelte";
import ReportPage from "./pages/Report.svelte";
import SignIn from "./pages/SignIn.svelte";
import { match, navigate, route } from "./router.svelte";

let me = $state<{ email: string } | null>(null);
let checked = $state(false);

async function refreshMe() {
  me = await api<{ email: string }>("/me").catch(() => null);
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
const project = $derived(match("/projects/:project", route.path));
</script>

<main>
  <!-- Signed out, the sign-in page is the whole page: its wordmark is the name. -->
  {#if me || route.path !== "/sign-in"}
  <nav>
    <a class="brand brutal-wordmark" href="/">Brutal</a>
    <span>
      <a href="https://thatsbrutal.fyi/docs">Docs</a>
      {#if me}
        <span class="muted">· {me.email} · <button class="link" onclick={signOut}>Sign out</button></span>
      {:else if checked && route.path !== "/sign-in"}
        · <a href="/sign-in">Sign in</a>
      {/if}
    </span>
  </nav>
  {/if}

  {#if route.path === "/"}
    <Projects />
  {:else if route.path === "/sign-in"}
    <SignIn />
  {:else if route.path === "/projects"}
    <Projects />
  {:else if report}
    <ReportPage projectId={report.project ?? ""} reportId={report.id ?? ""} />
  {:else if project}
    <ProjectPage projectId={project.project ?? ""} />
  {:else}
    <h1>Not found</h1>
    <p><a href="/">Home</a></p>
  {/if}
</main>
