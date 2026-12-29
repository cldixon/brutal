# @brutal-ai/design

Brutal's one design system. The landing page and docs (`site/web`), the instance's web app (`app/`)
and the pages its Worker renders (`app/src/consent.css`) all take their look from here; each keeps
only its own layout.

- `src/tokens.css`, `src/tokens.ts`: type, spacing, the wordmark's extrusion, and the black and white
  that `.dark` turns over, as `--brutal-<name>`. Change both files; a test fails when they differ.
- `src/palette.css`: every other colour, light and `.dark`, under the names shadcn-svelte reads
  (`--background`, `--muted-foreground`, …). A surface never writes a colour of its own.
- `src/fonts.css`, `src/wordmark.css`: Archivo Black (OFL 1.1), self-hosted, and `.brutal-wordmark`.
- `src/block.css`: `.brutal-block`, a box in the wordmark's outline and extrusion. For one thing on a page.
- `src/fist.svg`, `src/fist.css`: the gloved fist, `.brutal-fist`, that points at the next step and
  punches when its link is pointed at. Drawn inline, once a page.
- `src/nav.css`: `.brutal-nav`, the grouped list of pages in a side panel (the docs, the instance's
  Settings).
- `src/button.css`: `.brutal-button`, the one main action, and `.brutal-link`, every quieter one, for a
  surface without the Svelte components (the landing page).
- `src/prose.css`: `.brutal-prose`, long text for reading (the docs): headings, links, code with a
  copy button, tables.
- `src/tailwind.css`: Tailwind with the palette as its colours, for a surface that uses the
  components.
- `src/lib/`: the Svelte components, imported as `$lib/…` (an alias each app sets).
  `components/ui` is shadcn-svelte's, kept as it comes: add one with `bunx shadcn-svelte add <name>`
  here. Beside it, ours: `Copy`, `Row`, `Empty`, `BrandIcon`.
- `public/`: files served at a site's root: the icons, and `theme.js`, which sets `.dark` on `<html>`
  before the first paint and works any `data-theme-toggle` button.

Icons are Lucide's (`@lucide/svelte` in the app, `@lucide/astro` on the site), as they come.
