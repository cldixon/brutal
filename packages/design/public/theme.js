// A page's theme: loaded in <head> before the page is drawn, so a dark one never flashes white. The
// choice is kept in this browser; without one it follows the system, or is light on a page whose
// <html> has `data-default-theme="light"` (the docs). A `data-theme-toggle` button
// switches it (the site's docs); the instance's Settings has its own control (theme.svelte.ts).
(() => {
  const KEY = "brutal-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const byDefault = () => root.dataset.defaultTheme !== "light" && system.matches;
  const apply = () => {
    const theme = localStorage.getItem(KEY);
    root.classList.toggle("dark", theme ? theme === "dark" : byDefault());
  };
  apply();
  system.addEventListener("change", apply);
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.("[data-theme-toggle]")) return;
    const dark = !root.classList.contains("dark");
    // Back at the default, follow it again.
    if (dark === byDefault()) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, dark ? "dark" : "light");
    apply();
  });
})();
