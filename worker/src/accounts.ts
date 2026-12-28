/**
 * The account layer in D1: the instance's owner, sessions, projects and their keys. Each
 * project's reports live in its own Durable Object (src/project.ts), never here. Every query
 * about a project is scoped to its owner. Adapted from Tempra (cldixon/tempra, worker/src).
 *
 * Free of Worker APIs beyond D1's shape: the `brutal` CLI (instance/cli) runs the same functions
 * over Cloudflare's D1 API to migrate, set the owner, and make projects and keys.
 */

type Migration = { name: string; statements: string[] };

/** Never edit or reorder one that has shipped; add a new one. One statement per entry. */
const MIGRATIONS: Migration[] = [
  {
    name: "0001_accounts",
    statements: [
      `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      )`,
      // One live code per email; the code's hash is bound to the email it went to.
      `CREATE TABLE signin_codes (
        email TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL,
        tries INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`,
      `CREATE TABLE sessions (
        hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`,
      "CREATE INDEX sessions_user ON sessions (user_id)",
      `CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX projects_owner ON projects (owner_id, created_at)",
      `CREATE TABLE keys (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('ingest', 'read')),
        name TEXT NOT NULL,
        hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX keys_project ON keys (project_id)",
    ],
  },
  {
    // Invite-only sign-up, as Tempra: who may sign up, and who asked without an invite.
    name: "0002_invites_waitlist",
    statements: [
      "CREATE TABLE invites (email TEXT PRIMARY KEY, created_at TEXT NOT NULL)",
      // decision: null while waiting, then 'invited' or 'dismissed' (the operator's call).
      `CREATE TABLE waitlist (
        email TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        decision TEXT,
        decided_at TEXT
      )`,
    ],
  },
  {
    // A person's connections to GitHub and Linear (src/integrations.ts), their tokens sealed with
    // AES-GCM under INTEGRATIONS_KEY; a connect attempt's state, bound to the session; and each
    // project's default target for issues.
    name: "0003_integrations",
    statements: [
      `CREATE TABLE integrations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('github', 'linear')),
        account TEXT NOT NULL,
        access_token TEXT NOT NULL,
        refresh_token TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, provider, account)
      )`,
      `CREATE TABLE integration_states (
        hash TEXT PRIMARY KEY,
        session_hash TEXT NOT NULL,
        provider TEXT NOT NULL,
        verifier TEXT NOT NULL,
        return_to TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`,
      `CREATE TABLE project_issue_targets (
        project_id TEXT PRIMARY KEY,
        integration_id TEXT NOT NULL,
        target TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    // Self-hosted: one owner per instance, set by `brutal setup`, who signs in through Cloudflare
    // Access. The hosted service's sign-in codes, invites and waitlist are gone with it.
    name: "0004_instance_owner",
    statements: [
      `CREATE TABLE instance (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        owner_id TEXT NOT NULL,
        claimed_at TEXT NOT NULL
      )`,
      "DROP TABLE signin_codes",
      "DROP TABLE invites",
      "DROP TABLE waitlist",
    ],
  },
];

/**
 * Brings the database up to date. Each migration is one batch that starts by recording its own
 * name, so if two isolates race, the loser's batch fails and rolls back.
 */
async function migrate(db: D1Database): Promise<void> {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
    )
    .run();
  const { results } = await db.prepare("SELECT name FROM _migrations").all<{ name: string }>();
  const applied = new Set(results.map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    try {
      await db.batch([
        db
          .prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)")
          .bind(m.name, new Date().toISOString()),
        ...m.statements.map((sql) => db.prepare(sql)),
      ]);
    } catch (error) {
      const row = await db.prepare("SELECT 1 FROM _migrations WHERE name = ?").bind(m.name).first();
      if (!row) throw error;
    }
  }
}

const ready = new WeakMap<D1Database, Promise<void>>();

/** The migrated database, once per isolate; a failed attempt is forgotten so the next retries. */
export function migrated(db: D1Database): Promise<D1Database> {
  let done = ready.get(db);
  if (!done) {
    done = migrate(db).catch((error) => {
      ready.delete(db);
      throw error;
    });
    ready.set(db, done);
  }
  return done.then(() => db);
}

// --- Crypto helpers ---------------------------------------------------------------------------

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function newId(prefix: string): string {
  return `${prefix}_${randomHex(10)}`;
}

const now = () => new Date().toISOString();

// --- The owner --------------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
/** Whether an (already normalized) email may own an instance. */
export const emailOk = (email: string) => EMAIL.test(email) && email.length <= 254;

/** The instance's owner, or null before `brutal setup` has set one. */
export async function instanceOwner(db: D1Database): Promise<User | null> {
  return db
    .prepare(
      `SELECT users.id AS id, users.email AS email
       FROM instance JOIN users ON users.id = instance.owner_id WHERE instance.id = 1`,
    )
    .first<User>();
}

/**
 * Makes `rawEmail` the owner while nobody is; returns whoever owns the instance after, so a
 * second claim changes nothing and is told whose it is.
 */
export async function claimInstance(db: D1Database, rawEmail: string): Promise<User> {
  const email = normalizeEmail(rawEmail);
  const already = await instanceOwner(db);
  if (already) return already;
  await db
    .prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, ?)")
    .bind(newId("usr"), email, now())
    .run();
  await db
    .prepare(
      `INSERT OR IGNORE INTO instance (id, owner_id, claimed_at)
       SELECT 1, users.id, ? FROM users WHERE users.email = ?`,
    )
    .bind(now(), email)
    .run();
  const owner = await instanceOwner(db);
  if (!owner) throw new Error("The instance's owner could not be recorded.");
  return owner;
}

// --- Sessions ---------------------------------------------------------------------------------

export const SESSION_COOKIE = "__Host-brutal_session";
export const SESSION_DAYS = 30;

/** A new session for `userId`; returns the secret for the cookie (only its hash is stored). */
export async function newSession(db: D1Database, userId: string): Promise<string> {
  const secret = randomHex(32);
  await db
    .prepare("INSERT INTO sessions (hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(
      await sha256(secret),
      userId,
      now(),
      new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString(),
    )
    .run();
  return secret;
}

export async function sessionUser(db: D1Database, secret: string): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT users.id AS id, users.email AS email, sessions.expires_at AS expires_at
       FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.hash = ?`,
    )
    .bind(await sha256(secret))
    .first<User & { expires_at: string }>();
  if (!row || Date.parse(row.expires_at) < Date.now()) return null;
  return { id: row.id, email: row.email };
}

export async function endSession(db: D1Database, secret: string): Promise<void> {
  await db
    .prepare("DELETE FROM sessions WHERE hash = ?")
    .bind(await sha256(secret))
    .run();
}

// --- Projects and keys ------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  created_at: string;
}

export type KeyKind = "ingest" | "read";

export interface KeyInfo {
  id: string;
  kind: KeyKind;
  name: string;
  created_at: string;
}

/** A key as the API finds it from its secret: which project, and what it may do. */
export interface Key {
  id: string;
  kind: KeyKind;
  project_id: string;
}

export async function listProjects(db: D1Database, ownerId: string): Promise<Project[]> {
  const { results } = await db
    .prepare(
      "SELECT id, name, created_at FROM projects WHERE owner_id = ? ORDER BY created_at DESC",
    )
    .bind(ownerId)
    .all<Project>();
  return results;
}

export async function createProject(
  db: D1Database,
  ownerId: string,
  name: string,
): Promise<Project> {
  const project = { id: newId("prj"), name, created_at: now() };
  await db
    .prepare("INSERT INTO projects (id, owner_id, name, created_at) VALUES (?, ?, ?, ?)")
    .bind(project.id, ownerId, name, project.created_at)
    .run();
  return project;
}

/** The project if `ownerId` owns it; null otherwise, so a stranger's request is a 404. */
export async function ownedProject(
  db: D1Database,
  ownerId: string,
  projectId: string,
): Promise<Project | null> {
  return db
    .prepare("SELECT id, name, created_at FROM projects WHERE id = ? AND owner_id = ?")
    .bind(projectId, ownerId)
    .first<Project>();
}

const PREFIX: Record<KeyKind, string> = { ingest: "brutal_ingest_", read: "brutal_read_" };

/** A new key for a project; returns the secret, shown once (only its hash is stored). */
export async function createKey(
  db: D1Database,
  projectId: string,
  kind: KeyKind,
  name: string,
): Promise<{ key: KeyInfo; secret: string }> {
  const secret = PREFIX[kind] + randomHex(24);
  const key = { id: newId("key"), kind, name, created_at: now() };
  await db
    .prepare(
      "INSERT INTO keys (id, project_id, kind, name, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(key.id, projectId, kind, name, await sha256(secret), key.created_at)
    .run();
  return { key, secret };
}

export async function listKeys(db: D1Database, projectId: string): Promise<KeyInfo[]> {
  const { results } = await db
    .prepare("SELECT id, kind, name, created_at FROM keys WHERE project_id = ? ORDER BY created_at")
    .bind(projectId)
    .all<KeyInfo>();
  return results;
}

/** Revokes a key of this project; false when it has no such key. */
export async function revokeKey(
  db: D1Database,
  projectId: string,
  keyId: string,
): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM keys WHERE id = ? AND project_id = ?")
    .bind(keyId, projectId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function findKey(db: D1Database, secret: string): Promise<Key | null> {
  if (!secret.startsWith("brutal_")) return null;
  return db
    .prepare("SELECT id, kind, project_id FROM keys WHERE hash = ?")
    .bind(await sha256(secret))
    .first<Key>();
}

/** The secret from `Authorization: Bearer …`. */
export function bearer(header: string | null | undefined): string | null {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}
