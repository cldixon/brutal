/** The web app's theme, kept in this browser: follow the system, or always light or dark. */
export type Theme = "system" | "light" | "dark";

// @brutal-ai/design's public/theme.js reads it too, before the page is drawn. "system" is stored as nothing.
const KEY = "brutal-theme";
const system = matchMedia("(prefers-color-scheme: dark)");
const stored = localStorage.getItem(KEY);

export const theme = $state<{ value: Theme }>({
  value: stored === "light" || stored === "dark" ? stored : "system",
});

function apply() {
  const dark = theme.value === "system" ? system.matches : theme.value === "dark";
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(value: Theme) {
  theme.value = value;
  if (value === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, value);
  apply();
}

system.addEventListener("change", apply);
apply();
