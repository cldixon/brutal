import type { Report } from "@brutal-ai/schema";
import { navigate } from "./router.svelte";

export type { Report };
export interface Project {
  id: string;
  name: string;
  created_at: string;
}
export interface KeyInfo {
  id: string;
  kind: "ingest" | "read";
  name: string;
  created_at: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Calls the Worker's /api. Signed out on a page that needs it: off to sign in. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    headers: init.body === undefined ? {} : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401 && path !== "/me") {
    // Several calls can be refused at once; the first remembers the page.
    if (location.pathname !== "/sign-in") {
      navigate(`/sign-in?next=${encodeURIComponent(location.pathname)}`, true);
    }
  }
  if (!res.ok)
    throw new ApiError(data.error ?? `Something went wrong (${res.status}).`, res.status);
  return data as T;
}

export interface Me {
  email: string;
  /** The Brutal version this instance runs. */
  version: string;
}
export interface Connection {
  id: string;
  client: string;
  access: "report" | "triage";
  created_at: string;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const minute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const date = (iso: string) => day.format(new Date(iso));
export const when = (iso: string) => minute.format(new Date(iso));

/** worked_around, as people read it: worked around. */
export const words = (value: string) => value.replaceAll("_", " ");
