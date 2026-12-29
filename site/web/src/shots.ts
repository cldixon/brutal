/**
 * The docs' pictures of the web app, drawn by scripts/app-shot.ts. A docs page has one as a plain
 * markdown image, `![what it shows](/shots/x.png)`, as it has a diagram (diagrams.ts). On the page
 * it is x.png or, in the dark theme, x-dark.png; on a phone, x-narrow.png or x-narrow-dark.png.
 */
const files = import.meta.glob<string>("./shots/*.png", {
  eager: true,
  query: "?inline",
  import: "default",
});

export const shots = Object.entries(files).map(([file, data]) => ({
  name: file.replace(/^.*\/(.+)\.png$/, "$1"),
  png: Buffer.from(data.replace(/^data:image\/png;base64,/, ""), "base64"),
}));

/** The attributes that give a picture its place before it loads. */
function source(name: string) {
  const png = shots.find((s) => s.name === name)?.png;
  if (!png) throw new Error(`There is no shots/${name}.png`);
  // A PNG's size is at the start of the file.
  return {
    path: `/shots/${name}.png`,
    size: `width="${png.readUInt32BE(16)}" height="${png.readUInt32BE(20)}"`,
  };
}

/** Lazy, so the browser fetches only the theme that shows. */
function picture(name: string, theme: "" | "-dark", className: string, alt: string): string {
  const wide = source(`${name}${theme}`);
  const narrow = source(`${name}-narrow${theme}`);
  return `<picture class="${className}"><source media="(max-width: 34rem)" srcset="${narrow.path}" ${narrow.size}><img src="${wide.path}" ${wide.size} alt="${alt}" loading="lazy"></picture>`;
}

/** A docs page's HTML with each shot's image in the reader's theme and for their screen. */
export const withShots = (html: string) =>
  html.replace(/<p>(<img [^>]*>)<\/p>/g, (whole, img: string) => {
    const name = /src="\/shots\/([\w-]+)\.png"/.exec(img)?.[1];
    const alt = /alt="([^"]+)"/.exec(img)?.[1];
    if (!name) return whole;
    if (!alt) throw new Error(`shots/${name}.png needs alt text`);
    return `<figure class="shot">${picture(name, "", "light", alt)}${picture(name, "-dark", "dark-only", alt)}</figure>`;
  });
