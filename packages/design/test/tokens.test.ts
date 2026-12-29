import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cssVar, DARK_TOKENS, TOKENS, type TokenName } from "../src/tokens.ts";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

/** The custom properties a file declares in its `:root` or `.dark` block. */
function declared(css: string, selector: string): Record<string, string> {
  const block = css.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]?.trim()]),
  );
}
const asCss = (tokens: object) =>
  Object.fromEntries(Object.entries(tokens).map(([n, v]) => [cssVar(n as TokenName), v]));

test("tokens.css and tokens.ts say the same, in light and dark", () => {
  const css = read("tokens.css");
  expect(declared(css, ":root")).toEqual(asCss(TOKENS));
  expect(declared(css, ".dark")).toEqual(asCss(DARK_TOKENS));
});

test("every colour of the palette has a dark one", () => {
  const css = read("palette.css");
  const light = Object.keys(declared(css, ":root")).filter((n) => n !== "--radius");
  expect(light.length).toBeGreaterThan(15);
  expect(Object.keys(declared(css, ".dark"))).toEqual(light);
});
