import type { MarkdownInstance } from "astro";
import { withDiagrams } from "./diagrams";

/** The docs: each page is one markdown file in docs/, shown as HTML and served as it is too. */
interface Frontmatter {
  title: string;
  /** The page's name in the docs' navigation. */
  label: string;
  description: string;
  order: number;
}

const rendered = import.meta.glob<MarkdownInstance<Frontmatter>>("./docs/*.md", { eager: true });
const raw = import.meta.glob<string>("./docs/*.md", {
  eager: true,
  query: "?raw",
  import: "default",
});

export const docs = Object.entries(rendered)
  .map(([file, page]) => {
    const slug = file.replace(/^.*\/(.+)\.md$/, "$1");
    const { title, label, description, order } = page.frontmatter;
    const body = (raw[file] ?? "").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
    return {
      slug,
      path: slug === "index" ? "/docs" : `/docs/${slug}`,
      title,
      label,
      description,
      order,
      html: async () => withDiagrams(await page.compiledContent()),
      markdown: `# ${title}\n\n${body}\n`,
    };
  })
  .sort((a, b) => a.order - b.order);

export type Doc = (typeof docs)[number];

export const ORIGIN = "https://thatsbrutal.fyi";

export const markdown = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
