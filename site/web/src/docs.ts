import type { MarkdownInstance } from "astro";
import { withDiagrams } from "./diagrams";

/** The docs: each page is one markdown file in docs/, shown as HTML and served as it is too. */
interface Frontmatter {
  title: string;
  /** The page's name in the docs' navigation. */
  label: string;
  description: string;
}

/**
 * The left panel: what a reader needs, in the order they need it. First what Brutal is and getting
 * one; then a first report, by where the agent is; then acting on reports; then looking after the
 * instance; last, what is looked up. Every page is in it once, and "Next" follows it.
 */
const SECTIONS = [
  { title: "Get started", pages: ["index", "deploy"] },
  { title: "Collect reports", pages: ["connect", "mcp-servers", "sdk"] },
  // Using an instance day to day (issue #44) goes first here, once it's written.
  { title: "Act on reports", pages: ["triage"] },
  { title: "Run your instance", pages: ["manage", "integrations"] },
  { title: "Reference", pages: ["api"] },
];

const rendered = import.meta.glob<MarkdownInstance<Frontmatter>>("./docs/*.md", { eager: true });
const raw = import.meta.glob<string>("./docs/*.md", {
  eager: true,
  query: "?raw",
  import: "default",
});

export const ORIGIN = "https://thatsbrutal.fyi";

/** Links in the markdown lead to the other pages' markdown, at addresses that work anywhere. */
const forAgents = (body: string) =>
  body
    .replace(/<a id="[\w-]+"><\/a>/g, "")
    .replace(
      /\]\((\/docs(?:\/[\w-]+)?)(#[\w-]+)?\)/g,
      (_, path, hash = "") => `](${ORIGIN}${path}.md${hash})`,
    )
    .replace(/\]\(\/diagrams\//g, `](${ORIGIN}/diagrams/`);

function load(slug: string) {
  const file = `./docs/${slug}.md`;
  const page = rendered[file];
  if (!page) throw new Error(`There is no docs/${slug}.md`);
  const { title, label, description } = page.frontmatter;
  const body = (raw[file] ?? "").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  return {
    slug,
    path: slug === "index" ? "/docs" : `/docs/${slug}`,
    title,
    label,
    description,
    /** Its main headings, listed under it in the panel while it's open. */
    headings: page.getHeadings().filter((h) => h.depth === 2),
    /** Every address within it: its headings, and the `<a id>`s that keep moved ones working. */
    anchors: [
      ...page.getHeadings().map((h) => h.slug),
      ...[...body.matchAll(/<a id="([\w-]+)">/g)].map((m) => m[1]),
    ],
    body,
    html: async () => withDiagrams(await page.compiledContent()),
    markdown: `# ${title}\n\n${forAgents(body)}\n`,
  };
}

export const sections = SECTIONS.map(({ title, pages }) => ({ title, pages: pages.map(load) }));
export const docs = sections.flatMap((s) => s.pages);

// A page nobody can find, or a link that leads nowhere, fails the build.
for (const file of Object.keys(rendered)) {
  if (!docs.some((d) => file === `./docs/${d.slug}.md`))
    throw new Error(`${file} is in no section`);
}
for (const { slug, path, body } of docs) {
  for (const [link, to = path, hash] of body.matchAll(
    /\]\((\/docs(?:\/[\w-]+)?)?(?:#([\w-]+))?\)/g,
  )) {
    const target = docs.find((d) => d.path === to);
    if (!target || (hash && !target.anchors.includes(hash))) {
      throw new Error(`docs/${slug}.md links to nothing: ${link}`);
    }
  }
}

export type Doc = (typeof docs)[number];

export const markdown = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
