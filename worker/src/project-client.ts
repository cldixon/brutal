import type { ReportInput } from "@brutal-ai/schema";
import { newId, type ProjectReports, type ReportFilter } from "./reports";

/** A project's Durable Object as the Worker calls it: `insert` also takes the report's id. */
export type ProjectStub = Omit<ProjectReports, "insert"> & {
  insert(
    input: ReportInput,
    keyId: string | null,
    id: string,
    requestId: string | null,
  ): ReturnType<ProjectReports["insert"]>;
};

/** Ten seconds in all: a new project's object has failed every call for more than two (CI, #43). */
const RETRY_MS = [100, 400, 1500, 3000, 5000];

/** What an error from the platform says about itself; its message is often empty. */
function describe(error: unknown): string {
  const e = error as Record<string, unknown>;
  const flags = ["remote", "retryable", "overloaded", "durableObjectReset"].filter((f) => e?.[f]);
  return `${String(error)}${flags.length ? ` (${flags.join(", ")})` : ""}`;
}

/**
 * A project's reports, through its Durable Object. Cloudflare resets objects on every deploy and
 * now and then besides, and a call that meets one throws, so calls are tried again, each time on
 * a new stub (one that has thrown stays broken). Every call is safe to repeat: a report's id is
 * made here, so a filing whose answer was lost is not stored twice. An overloaded object is left
 * alone.
 */
export function projectReports(
  stub: () => ProjectStub,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)),
): ProjectReports {
  const call = async <T>(run: (stub: ProjectStub) => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run(stub());
      } catch (error) {
        const wait = RETRY_MS[attempt];
        const { overloaded } = error as { overloaded?: boolean };
        if (wait === undefined || overloaded) {
          console.error(`A project's Durable Object failed; giving up: ${describe(error)}`);
          throw error;
        }
        console.warn(
          `A project's Durable Object failed; trying again in ${wait} ms: ${describe(error)}`,
        );
        await sleep(wait);
      }
    }
  };
  return {
    insert: (input, keyId, requestId = null) => {
      const id = newId("rep");
      return call((s) => s.insert(input, keyId, id, requestId));
    },
    get: (id) => call((s) => s.get(id)),
    list: (filter?: ReportFilter) => call((s) => s.list(filter)),
    summary: () => call((s) => s.summary()),
    update: (id, update) => call((s) => s.update(id, update)),
    delete: (id) => call((s) => s.delete(id)),
    deleteConversation: (id) => call((s) => s.deleteConversation(id)),
    deleteUser: (id) => call((s) => s.deleteUser(id)),
    retention: () => call((s) => s.retention()),
    setRetention: (days) => call((s) => s.setRetention(days)),
  };
}
