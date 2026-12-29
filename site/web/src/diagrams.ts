/**
 * The docs' diagrams. A docs page has one as a plain markdown image, `![what it says](/diagrams/x.svg)`,
 * so whoever reads the markdown gets the alt text and an address that works. On the page it is
 * drawn inline instead, for the page's fonts, from diagrams/x.svg or, on a phone, x-narrow.svg.
 * No `<style>` or style attributes in the files: the CSP refuses them.
 */
const files = import.meta.glob<string>("./diagrams/*.svg", {
  eager: true,
  query: "?raw",
  import: "default",
});

export const diagrams = Object.entries(files).map(([file, svg]) => ({
  name: file.replace(/^.*\/(.+)\.svg$/, "$1"),
  svg,
}));

function inline(name: string, className: string): string {
  const svg = diagrams.find((d) => d.name === name)?.svg;
  if (!svg) throw new Error(`There is no diagrams/${name}.svg`);
  return svg.replace("<svg ", `<svg class="${className}" aria-hidden="true" `);
}

/** A docs page's HTML with each diagram's image drawn inline, its alt text kept as its label. */
export const withDiagrams = (html: string) =>
  html.replace(/<p>(<img [^>]*>)<\/p>/g, (whole, img: string) => {
    const name = /src="\/diagrams\/([\w-]+)\.svg"/.exec(img)?.[1];
    const alt = /alt="([^"]+)"/.exec(img)?.[1];
    if (!name) return whole;
    if (!alt) throw new Error(`diagrams/${name}.svg needs alt text`);
    return `<figure class="diagram" role="img" aria-label="${alt}">${inline(name, "wide")}${inline(`${name}-narrow`, "narrow")}</figure>`;
  });
