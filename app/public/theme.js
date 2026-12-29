// Before the page is drawn, so a dark one never flashes white; src/theme.svelte.ts does the rest.
(() => {
  const theme = localStorage.getItem("brutal-theme");
  const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
})();
