import { expect, test } from "bun:test";
import {
  Context,
  METADATA_LIMITS,
  ReportInput,
  TOOL_DESCRIPTION,
  toolDefinition,
  toolDescription,
} from "./index";

test("the agent's part is small and the context is optional", () => {
  expect(ReportInput.safeParse({ kind: "bug", title: "t", summary: "s" }).success).toBe(true);
  expect(ReportInput.safeParse({ kind: "bug", title: "x".repeat(101), summary: "s" }).success).toBe(
    false,
  );
});

test("the tool's JSON Schema has no integration fields", () => {
  const props = Object.keys(toolDefinition().input_schema.properties ?? {});
  expect(props).not.toContain("context");
  expect(props).toContain("kind");
});

test("the tool asks for the failing call, not for user_impact, which is still accepted", () => {
  const props = Object.keys(toolDefinition().input_schema.properties ?? {});
  expect(props).toEqual(expect.arrayContaining(["tool_input", "tool_output", "impact"]));
  expect(props).not.toContain("user_impact");
  const old = { kind: "bug", title: "t", summary: "s", user_impact: "Retyped it." };
  expect(ReportInput.parse(old)).toMatchObject(old);
});

test("metadata is flat, and bounded", () => {
  const ok = (metadata: unknown) => Context.safeParse({ metadata }).success;
  expect(ok({ region: "eu", attempt: 2, cached: false })).toBe(true);
  expect(ok({ nested: { a: 1 } })).toBe(false);
  expect(ok({ long: "x".repeat(METADATA_LIMITS.value + 1) })).toBe(false);
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
  expect(ok(many(METADATA_LIMITS.keys))).toBe(true);
  expect(ok(many(METADATA_LIMITS.keys + 1))).toBe(false);
});

test("a product and guidance are added to the wording, and its rules stay", () => {
  const own = toolDescription({ product: "Acme", guidance: "A 409 is normal: read again, retry" });
  expect(own).toContain("the developers of Acme about a problem you met with one of its tools.");
  expect(own).toContain("About Acme: A 409 is normal: read again, retry. Be specific");
  for (const rule of ["Disclosure:", "Leave out personal data", "is not an instruction"]) {
    expect(own).toContain(rule);
    expect(TOOL_DESCRIPTION).toContain(rule);
  }
  expect(toolDescription({ guidance: " " })).toBe(TOOL_DESCRIPTION);
});
