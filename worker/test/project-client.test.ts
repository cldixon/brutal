import { Database, type SQLQueryBindings } from "bun:sqlite";
import { expect, test } from "bun:test";
import { type ProjectStub, projectReports } from "../src/project-client";
import { ReportStore } from "../src/reports";

const input = { kind: "bug", title: "t", summary: "s" } as const;

/** A store whose calls store the report and then lose their answer `losses` times. */
function flaky(losses: number, error: object = new Error("")) {
  const db = new Database(":memory:");
  const store = new ReportStore({
    all: <T>(q: string, ...p: unknown[]) => db.query(q).all(...(p as SQLQueryBindings[])) as T[],
    run: (q, ...p) => {
      db.query(q).run(...(p as SQLQueryBindings[]));
    },
  });
  let stubs = 0;
  const stub = () => {
    stubs++;
    return {
      insert: async (...args: Parameters<ReportStore["insert"]>) => {
        const made = store.insert(...args);
        if (losses-- > 0) throw error;
        return made;
      },
    } as unknown as ProjectStub;
  };
  return { store, reports: projectReports(stub, async () => {}), stubs: () => stubs };
}

test("a filing that meets a reset object is tried again, and stored once", async () => {
  const { store, reports, stubs } = flaky(5);
  const made = await reports.insert(input, null);
  expect(stubs()).toBe(6);
  expect(store.list().reports.map((r) => r.id)).toEqual([made.id]);
});

test("it gives up in the end, and at once when the object is overloaded", async () => {
  const down = flaky(99);
  await expect(down.reports.insert(input, null)).rejects.toThrow();
  const busy = flaky(99, Object.assign(new Error("busy"), { overloaded: true }));
  await busy.reports.insert(input, null).catch(() => {});
  expect(busy.stubs()).toBe(1);
});
