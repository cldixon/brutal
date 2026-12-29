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

/** A project in the projects table; `reports` is null if they couldn't be counted. */
export interface ProjectSummary extends Project {
  reports: { total: number; new: number; last: string | null } | null;
}
export interface Me {
  email: string;
  /** The Brutal version this instance runs. */
  version: string;
}
/** Whether a newer Brutal is out (worker/src/updates.ts). */
export interface Update {
  latest: string | null;
  available: boolean;
  notes: string | null;
  pull_requests: string | null;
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

/** How long ago, in its largest whole unit: 5m ago, 3h ago, 2d ago; then the date. */
export function ago(iso: string): string {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 10_080) return `${Math.floor(minutes / 1440)}d ago`;
  return date(iso);
}

/** worked_around, as people read it: worked around. */
export const words = (value: string) => value.replaceAll("_", " ");
