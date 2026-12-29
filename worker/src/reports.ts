import type { Context, Report, ReportInput, ReportUpdate, Status } from "@brutal-ai/schema";

/**
 * One project's reports, in its own SQLite: the Project Durable Object's storage in production,
 * bun:sqlite in tests. Synchronous throughout, as the DO's SQL API is. Free of Worker APIs.
 */

/** The little of a SQLite handle this needs. */
export interface Sql {
  all<T>(sql: string, ...params: unknown[]): T[];
  run(sql: string, ...params: unknown[]): void;
}

/** A schema change. Never edit or reorder one that has shipped; add a new one. */
const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE reports (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      details TEXT,
      tool_name TEXT,
      impact TEXT,
      user_impact TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      issue_url TEXT,
      -- The integration's context as JSON; the fields people filter on are copied out.
      context TEXT NOT NULL DEFAULT '{}',
      conversation_id TEXT,
      agent_name TEXT,
      app_version TEXT,
      branch TEXT,
      environment TEXT,
      key_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    "CREATE INDEX reports_kind ON reports (kind, id)",
    "CREATE INDEX reports_status ON reports (status, id)",
    "CREATE INDEX reports_tool ON reports (tool_name, id)",
  ],
  // The eval_candidate kind was dropped (it invited the user's task, and so their data, into a
  // feedback report); what was filed under it stays, as `other`.
  ["UPDATE reports SET kind = 'other' WHERE kind = 'eval_candidate'"],
  // Deletion and retention (#18): the project's settings (its retention in days), and indexes for
  // deleting a conversation's reports and pruning old ones.
  [
    "CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS reports_conversation ON reports (conversation_id)",
    "CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at)",
  ],
  // The failing call as the agent saw it (#26), and the sender's id for a filing, so that one sent
  // again is stored once.
  [
    "ALTER TABLE reports ADD COLUMN tool_input TEXT",
    "ALTER TABLE reports ADD COLUMN tool_output TEXT",
    "ALTER TABLE reports ADD COLUMN request_id TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS reports_request ON reports (request_id)",
  ],
];

/** The retention a project may set, in days: none (null), or within this range. */
export const RETENTION_DAYS = { min: 1, max: 3650 } as const;

const DAY_MS = 86_400_000;

/** Whether `days` is a retention a project may set (null for none). */
export function validRetention(days: unknown): days is number | null {
  return (
    days === null ||
    (Number.isInteger(days) &&
      (days as number) >= RETENTION_DAYS.min &&
      (days as number) <= RETENTION_DAYS.max)
  );
}

let lastMs = 0;

/** Sortable ids: a millisecond timestamp (bumped so ids never tie), then randomness. */
export function newId(prefix: string): string {
  lastMs = Math.max(Date.now(), lastMs + 1);
  const rand = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}_${lastMs.toString(36).padStart(9, "0")}${Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

interface Row {
  id: string;
  kind: Report["kind"];
  title: string;
  summary: string;
  details: string | null;
  tool_name: string | null;
  tool_input: string | null;
  tool_output: string | null;
  impact: Report["impact"] | null;
  user_impact: string | null;
  status: Status;
  issue_url: string | null;
  context: string;
  created_at: string;
  updated_at: string;
}

function toReport(row: Row): Report {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    details: row.details ?? undefined,
    tool_name: row.tool_name ?? undefined,
    tool_input: row.tool_input ?? undefined,
    tool_output: row.tool_output ?? undefined,
    impact: row.impact ?? undefined,
    user_impact: row.user_impact ?? undefined,
    status: row.status,
    issue_url: row.issue_url,
    context: JSON.parse(row.context) as Context,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface ReportFilter {
  kind?: string;
  status?: string;
  tool_name?: string;
  impact?: string;
  agent_name?: string;
  app_version?: string;
  branch?: string;
  /** Only reports older than this report id (the next page's cursor). */
  before?: string;
  limit?: number;
}

const FILTER_COLUMNS = [
  "kind",
  "status",
  "tool_name",
  "impact",
  "agent_name",
  "app_version",
  "branch",
] as const;

export interface ReportPage {
  reports: Report[];
  next: string | null;
}

export interface ReportSummary {
  total: number;
  new: number;
  last: string | null;
}

export class ReportStore {
  constructor(private sql: Sql) {
    this.sql.run("CREATE TABLE IF NOT EXISTS _schema (version INTEGER NOT NULL)");
    const row = this.sql.all<{ version: number }>("SELECT version FROM _schema")[0];
    let version = row?.version ?? 0;
    if (!row) this.sql.run("INSERT INTO _schema (version) VALUES (0)");
    for (; version < MIGRATIONS.length; version++) {
      for (const statement of MIGRATIONS[version] ?? []) this.sql.run(statement);
      this.sql.run("UPDATE _schema SET version = ?", version + 1);
    }
  }

  /**
   * Storing the same id again changes nothing, so a filing can be retried (project-client.ts), and
   * neither does the same `requestId`, the sender's own id for it: the first report is returned.
   */
  insert(
    input: ReportInput,
    keyId: string | null,
    id = newId("rep"),
    requestId: string | null = null,
  ): Report {
    const now = new Date().toISOString();
    const ctx = input.context ?? {};
    this.sql.run(
      `INSERT INTO reports (id, kind, title, summary, details, tool_name, tool_input, tool_output,
        impact, user_impact, context, conversation_id, agent_name, app_version, branch, environment, key_id,
        request_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
      id,
      input.kind,
      input.title,
      input.summary,
      input.details ?? null,
      input.tool_name ?? null,
      input.tool_input ?? null,
      input.tool_output ?? null,
      input.impact ?? null,
      input.user_impact ?? null,
      JSON.stringify(ctx),
      ctx.conversation_id ?? null,
      ctx.agent_name ?? null,
      ctx.app_version ?? null,
      ctx.branch ?? null,
      ctx.environment ?? null,
      keyId,
      requestId,
      now,
      now,
    );
    const report = this.get(id) ?? (requestId ? this.byRequest(requestId) : null);
    if (!report) throw new Error("report vanished after insert");
    return report;
  }

  private byRequest(requestId: string): Report | null {
    const row = this.sql.all<Row>("SELECT * FROM reports WHERE request_id = ?", requestId)[0];
    return row ? toReport(row) : null;
  }

  get(id: string): Report | null {
    const row = this.sql.all<Row>("SELECT * FROM reports WHERE id = ?", id)[0];
    return row ? toReport(row) : null;
  }

  /** Newest first. `next` is the cursor for the following page, null on the last. */
  list(filter: ReportFilter = {}): ReportPage {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of FILTER_COLUMNS) {
      const value = filter[col];
      if (value) {
        where.push(`${col} = ?`);
        args.push(value);
      }
    }
    if (filter.before) {
      where.push("id < ?");
      args.push(filter.before);
    }
    const limit = Math.min(Math.max(Number(filter.limit) || 50, 1), 200);
    const rows = this.sql.all<Row>(
      `SELECT * FROM reports ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY id DESC LIMIT ?`,
      ...args,
      limit + 1,
    );
    const page = rows.slice(0, limit).map(toReport);
    return { reports: page, next: rows.length > limit ? (page.at(-1)?.id ?? null) : null };
  }

  /** How many reports there are, how many are still new, and when the last one came. */
  summary(): ReportSummary {
    const row = this.sql.all<ReportSummary>(
      `SELECT COUNT(*) AS total, COUNT(CASE WHEN status = 'new' THEN 1 END) AS new,
         MAX(created_at) AS last FROM reports`,
    )[0];
    return row ?? { total: 0, new: 0, last: null };
  }

  update(id: string, update: ReportUpdate): Report | null {
    const sets: string[] = [];
    const args: unknown[] = [];
    if (update.status !== undefined) {
      sets.push("status = ?");
      args.push(update.status);
    }
    if (update.issue_url !== undefined) {
      sets.push("issue_url = ?");
      args.push(update.issue_url);
    }
    if (sets.length) {
      sets.push("updated_at = ?");
      args.push(new Date().toISOString());
      this.sql.run(`UPDATE reports SET ${sets.join(", ")} WHERE id = ?`, ...args, id);
    }
    return this.get(id);
  }

  /** Deletes one report, for good. False if there was none. */
  delete(id: string): boolean {
    return this.sql.all("DELETE FROM reports WHERE id = ? RETURNING id", id).length > 0;
  }

  /** Deletes every report of one conversation (a user's deletion request); returns how many. */
  deleteConversation(conversationId: string): number {
    return this.sql.all(
      "DELETE FROM reports WHERE conversation_id = ? RETURNING id",
      conversationId,
    ).length;
  }

  /** Deletes every report made for one user (`context.user_id`); returns how many. */
  deleteUser(userId: string): number {
    return this.sql.all(
      "DELETE FROM reports WHERE json_extract(context, '$.user_id') = ? RETURNING id",
      userId,
    ).length;
  }

  /** The project's retention in days, or null to keep reports until deleted. */
  retention(): number | null {
    const row = this.sql.all<{ value: string }>(
      "SELECT value FROM settings WHERE name = 'retention_days'",
    )[0];
    return row ? Number(row.value) : null;
  }

  /** Sets the retention (null for none); throws on a value outside RETENTION_DAYS. */
  setRetention(days: number | null): number | null {
    if (!validRetention(days)) throw new Error("Retention is null or a whole number of days.");
    if (days === null) this.sql.run("DELETE FROM settings WHERE name = 'retention_days'");
    else
      this.sql.run(
        `INSERT INTO settings (name, value) VALUES ('retention_days', ?)
         ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
        String(days),
      );
    return days;
  }

  /** Deletes reports older than the retention, as of `now` (ms); returns how many. */
  prune(now: number): number {
    const days = this.retention();
    if (days === null) return 0;
    const cutoff = new Date(now - days * DAY_MS).toISOString();
    return this.sql.all("DELETE FROM reports WHERE created_at < ? RETURNING id", cutoff).length;
  }
}

/** What the app asks of a project's reports: the store's methods, asynchronous (DO RPC). */
export interface ProjectReports {
  /** With a `requestId` already stored, returns that report and stores nothing. */
  insert(input: ReportInput, keyId: string | null, requestId?: string | null): Promise<Report>;
  get(id: string): Promise<Report | null>;
  list(filter?: ReportFilter): Promise<ReportPage>;
  summary(): Promise<ReportSummary>;
  update(id: string, update: ReportUpdate): Promise<Report | null>;
  delete(id: string): Promise<boolean>;
  deleteConversation(conversationId: string): Promise<number>;
  deleteUser(userId: string): Promise<number>;
  retention(): Promise<number | null>;
  /** Also arms (or disarms) the project's daily prune. */
  setRetention(days: number | null): Promise<number | null>;
}
