import type { Api } from "./access-app.ts";

interface Result {
  results?: Record<string, unknown>[];
  meta?: { changes?: number };
}

/**
 * An instance's D1 database as the Worker's code sees one, over Cloudflare's API: only what
 * worker/src/accounts.ts uses, so `brutal setup` migrates the database and sets its owner, and
 * `brutal projects` and `brutal keys` work, with the very functions the Worker runs.
 */
export function remoteD1(api: Api, databaseId: string): D1Database {
  interface Statement {
    sql: string;
    params: unknown[];
  }
  const post = async (body: unknown): Promise<Result[]> => {
    const out = await api("POST", `/d1/database/${databaseId}/query`, body);
    return (Array.isArray(out) ? out : [out]) as Result[];
  };
  const answer = (r: Result | undefined) => ({
    success: true,
    results: r?.results ?? [],
    meta: r?.meta ?? {},
  });
  const statement = (sql: string, params: unknown[] = []) => {
    const run = async () => answer((await post({ sql, params }))[0]);
    return {
      sql,
      params,
      bind: (...values: unknown[]) => statement(sql, values),
      run,
      all: run,
      first: async () => (await run()).results[0] ?? null,
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Statement[]) =>
      (await post({ batch: statements.map(({ sql, params }) => ({ sql, params })) })).map(answer),
  } as unknown as D1Database;
}
