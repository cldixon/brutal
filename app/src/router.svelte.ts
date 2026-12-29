/** A tiny router: the path in a rune, pushState for links within the app. */
export const route = $state({
  path: location.pathname,
  query: location.search,
  hash: location.hash,
});

function sync() {
  route.path = location.pathname;
  route.query = location.search;
  route.hash = location.hash;
}

export function navigate(to: string, replace = false) {
  const samePage = new URL(to, location.href).pathname === location.pathname;
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  sync();
  if (!samePage) window.scrollTo(0, 0);
}

window.addEventListener("popstate", sync);

// Same-site links move within the app instead of reloading it.
window.addEventListener("click", (event) => {
  const a = (event.target as Element | null)?.closest("a");
  if (!a || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || a.target) return;
  const url = new URL(a.href);
  // Sign-in is the Worker's page, behind Cloudflare Access: it loads as a page, not an app route.
  if (url.origin !== location.origin || url.pathname === "/sign-in/access") return;
  event.preventDefault();
  navigate(url.pathname + url.search + url.hash);
});

/** The parts of a path that match a pattern such as /projects/:id, or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split("/");
  const got = path.replace(/\/+$/, "").split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const w = want[i] ?? "";
    const g = decodeURIComponent(got[i] ?? "");
    if (w.startsWith(":")) params[w.slice(1)] = g;
    else if (w !== g) return null;
  }
  return params;
}
