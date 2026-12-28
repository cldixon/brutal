/**
 * The Cloudflare Access application an instance's owner signs in through (after Tempra's
 * worker/scripts/access-app.ts): one self-hosted application over one path of the instance's
 * host, `/sign-in/access`, using the one-time PIN login, with a short session (Brutal's own
 * session is what lasts). Nothing else on the host is behind Access. Returns the team domain and
 * the audience tag the Worker is deployed with (`access` in brutal.config.json). Created when
 * missing, corrected when it differs, never deleted here; nothing else in the account is touched.
 * Safe to run again; `dryRun` only reads and says what it would do. It runs through cf, with the
 * owner's own Cloudflare login or an API token: no token ever reaches the Worker.
 *
 * The policy allows the owner's email alone: Access mails a PIN only to an email a policy allows,
 * so a stranger never authenticates and never takes one of the Zero Trust plan's seats.
 */

export type Api = (
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body?: unknown,
) => Promise<unknown>;

/** The path Access covers; the Worker's ACCESS_PATH (worker/src/signin.ts). */
export const SIGN_IN_PATH = "/sign-in/access";

export interface Want {
  /** The instance's Worker name; names the application and its policy. */
  worker: string;
  /** The instance's host: its custom domain, or `<worker>.<subdomain>.workers.dev`. */
  host: string;
  /** The name on Access's sign-in page ("Log in to …"); the Worker's name when unset. */
  title?: string;
  /** The owner's email, the one address the policy allows. */
  owner: string;
  /** How long Access's session for the path lasts; 5 minutes unless set. */
  sessionDuration?: string;
}

export interface Ensured {
  /** The Zero Trust team domain (the tokens' issuer). */
  team: string;
  /** The application's audience tag, or "" when a dry run would create it. */
  aud: string;
  /** What was (or, in a dry run, would be) done. */
  changes: string[];
}

/** What an API token needs for the Access steps of `brutal setup`, for the message when it lacks them. */
export const PERMISSIONS =
  '"Access: Organizations, Identity Providers, and Groups Write" and "Access: Apps and Policies Write"';

interface Idp {
  id: string;
  type: string;
}
interface PolicyRecord {
  id: string;
  name: string;
  decision: string;
  include: unknown[];
  require?: unknown[];
  exclude?: unknown[];
}
interface App {
  id: string;
  name: string;
  domain: string;
  aud: string;
  type: string;
  session_duration?: string;
  allowed_idps?: string[];
  auto_redirect_to_identity?: boolean;
  app_launcher_visible?: boolean;
  destinations?: { type: string; uri: string }[];
  policies?: { id: string }[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------ the Zero Trust organization

/**
 * Where an owner makes a Zero Trust organization by hand: the dashboard's Zero Trust onboarding
 * (developers.cloudflare.com/cloudflare-one/setup/), which asks for a team name and a plan, and a
 * payment method even for the Free plan, which is not charged.
 */
export const ZERO_TRUST_DASHBOARD = "https://one.dash.cloudflare.com/";

/** What the owner does when setup cannot make the organization itself, naming the team to pick. */
export function zeroTrustByHand(team: string): string {
  return `Make the Zero Trust organization in the dashboard: open ${ZERO_TRUST_DASHBOARD}, choose the account, enter the team name ${team} (or any free name), pick the Zero Trust Free plan and add a payment method when asked (Free is not charged), and finish. Then run \`bun run setup\` again.`;
}

/**
 * Whether an answer from GET /access/organizations means the account has no organization. The
 * API documents no shape for that answer; what is known is that a missing organization is not a
 * permission error, so anything that says "not found" (any status 404, or code 9999 / 12xxx with
 * such words) counts, and any other failure is passed on as it is.
 */
export function noOrganization(e: unknown): boolean {
  const why = String((e as Error)?.message ?? e);
  return (
    !permissionError(e) &&
    /\b404\b|not[ _]found|does not exist|no (zero trust |access )?organi[sz]ation/i.test(why)
  );
}

/**
 * The account's Zero Trust team domain, or null when it has no Zero Trust organization (the
 * answer has no `auth_domain`, or the API says there is none). A refusal for want of permission,
 * or any other failure, is thrown: it is not "no organization".
 */
export async function zeroTrustTeam(api: Api): Promise<string | null> {
  let org: Record<string, unknown> | null;
  try {
    org = (await api("GET", "/access/organizations")) as Record<string, unknown> | null;
  } catch (e) {
    if (noOrganization(e)) return null;
    throw e;
  }
  const team = String(org?.auth_domain ?? "");
  return team || null;
}

/** Whether an API error is a missing permission rather than a missing thing. */
export function permissionError(e: unknown): boolean {
  return /\b(401|403)\b|\[10000\]|\b10000\b|Authentication error|not authorized|Unauthorized/i.test(
    String((e as Error)?.message ?? e),
  );
}

/** Whether creating an organization failed because another account holds the team name. */
export function teamTaken(e: unknown): boolean {
  return /already (exists|taken|in use|registered)|\btaken\b|not available|unavailable|in use/i.test(
    String((e as Error)?.message ?? e),
  );
}

/**
 * A team name for a new Zero Trust organization, from the Worker's name: the subdomain of
 * `<team>.cloudflareaccess.com`, which is unique across Cloudflare, so `suffix` varies it.
 */
export function teamName(worker: string, suffix = ""): string {
  const base = worker.replace(/[^a-z0-9-]/g, "-").slice(0, 40);
  return suffix ? `${base}-${suffix}` : base;
}

/**
 * Makes sure the account has a Zero Trust organization; resolves to its team domain. When there
 * is none it creates one with `POST /access/organizations` (cf `zero-trust organization create`;
 * `name` and `auth_domain` are its two required fields), named `name` on
 * `<team>.cloudflareaccess.com`, trying `team`, then with a short suffix while another account
 * holds that name. Any other refusal (Cloudflare may want the dashboard's onboarding, with its
 * plan and payment method, first) ends with `zeroTrustByHand`, naming the team to pick.
 */
export async function ensureZeroTrust(
  api: Api,
  want: { team: string; name: string },
  dryRun = false,
  suffix: () => string = () => Math.random().toString(36).slice(2, 6),
): Promise<{ team: string; created: boolean }> {
  const found = await zeroTrustTeam(api);
  if (found) return { team: found, created: false };
  if (dryRun) return { team: `${want.team}.cloudflareaccess.com`, created: true };
  for (let attempt = 0; ; attempt++) {
    const team = attempt === 0 ? want.team : teamName(want.team, suffix());
    try {
      const org = (await api("POST", "/access/organizations", {
        name: want.name,
        auth_domain: `${team}.cloudflareaccess.com`,
      })) as Record<string, unknown> | null;
      // The answer is the organization; read it again when it is not.
      const made = String(org?.auth_domain ?? "") || (await zeroTrustTeam(api));
      return { team: made || `${team}.cloudflareaccess.com`, created: true };
    } catch (e) {
      if (permissionError(e)) throw e;
      if (teamTaken(e) && attempt < 2) continue;
      const why = String((e as Error)?.message ?? e)
        .split("\n")
        .map((l) => l.replace(/^[│┌└\s]+/, "").trim())
        .find((l) => /\[\d+\]|\b\d{3}\b/.test(l));
      throw new ZeroTrustByHand(
        `Cloudflare did not make a Zero Trust organization${why ? ` (${why})` : ""}.\n${zeroTrustByHand(want.team)}`,
      );
    }
  }
}

/** Setup could not make the organization: the message says what to click. */
export class ZeroTrustByHand extends Error {}

// ------------------------------------------------------------------ the application

/** The policy's include rule: the owner's email. */
export const allowed = (owner: string) => [{ email: { email: owner } }];

export async function ensureAccessApp(api: Api, want: Want, dryRun = false): Promise<Ensured> {
  const changes: string[] = [];
  const domain = `${want.host}${SIGN_IN_PATH}`;
  const sessionDuration = want.sessionDuration ?? "5m";

  const team = await zeroTrustTeam(api);
  if (!team) throw new Error("This account has no Zero Trust organization; create one first.");

  // The one-time PIN login (a code mailed to the person signing in).
  const idps = (await api("GET", "/access/identity_providers")) as Idp[];
  let otp = idps.find((i) => i.type === "onetimepin");
  if (!otp) {
    changes.push("create the one-time PIN login");
    otp = dryRun
      ? { id: "(new)", type: "onetimepin" }
      : ((await api("POST", "/access/identity_providers", {
          name: "One-time PIN",
          type: "onetimepin",
          config: {},
        })) as Idp);
  }

  // One reusable policy for the instance's sign-in.
  const policyName = `${want.worker}: sign-in`;
  const policyBody = {
    name: policyName,
    decision: "allow",
    include: allowed(want.owner),
    exclude: [],
    require: [],
  };
  const who = `only ${want.owner}, the owner`;
  const policies = (await api("GET", "/access/policies")) as PolicyRecord[];
  let policy = policies.find((p) => p.name === policyName);
  if (!policy) {
    changes.push(`create the policy "${policyName}" (allow ${who})`);
    policy = dryRun
      ? { id: "(new)", ...policyBody }
      : ((await api("POST", "/access/policies", policyBody)) as PolicyRecord);
  } else if (
    policy.decision !== "allow" ||
    !same(policy.include, policyBody.include) ||
    (policy.require ?? []).length > 0 ||
    (policy.exclude ?? []).length > 0
  ) {
    changes.push(`correct the policy "${policyName}" (allow ${who})`);
    if (!dryRun) {
      policy = (await api("PUT", `/access/policies/${policy.id}`, policyBody)) as PolicyRecord;
    }
  }

  // The application over the one path.
  const name = want.title ?? want.worker;
  const appBody = {
    name,
    domain,
    destinations: [{ type: "public", uri: domain }],
    type: "self_hosted",
    session_duration: sessionDuration,
    allowed_idps: [otp.id],
    auto_redirect_to_identity: true,
    app_launcher_visible: false,
    policies: [{ id: policy.id, precedence: 1 }],
  };
  const apps = (await api("GET", "/access/apps")) as App[];
  let app = apps.find(
    (a) => a.domain === domain || (a.destinations ?? []).some((d) => d.uri === domain),
  );
  if (!app) {
    changes.push(`create the application for ${domain}`);
    if (!dryRun) app = (await api("POST", "/access/apps", appBody)) as App;
  } else if (
    app.name !== name ||
    app.domain !== domain ||
    app.type !== "self_hosted" ||
    app.session_duration !== sessionDuration ||
    !same(app.allowed_idps, [otp.id]) ||
    app.auto_redirect_to_identity !== true ||
    !same(
      (app.policies ?? []).map((p) => p.id),
      [policy.id],
    )
  ) {
    changes.push(`correct the application for ${domain}`);
    if (!dryRun) app = (await api("PUT", `/access/apps/${app.id}`, appBody)) as App;
  }
  return { team, aud: app?.aud ?? "", changes };
}

// ------------------------------------------------------------------ reaching Cloudflare's API

/** Runs cf with these arguments and resolves to its output (cf.ts `cf`, or a stand-in). */
export type CfRun = (args: string[]) => Promise<string>;

/**
 * Cloudflare's API through cf's own commands, so they run with whatever cf is signed in with: the
 * owner's `cf auth login` session (whose default scopes include Access, Zero Trust and D1) or
 * CLOUDFLARE_API_TOKEN. cf picks the account (CLOUDFLARE_ACCOUNT_ID when the login reaches
 * several). Only the calls this file and the instance CLI make are mapped; any other is refused.
 * cf prints the API's `result` unwrapped.
 */
export function cfApi(run: CfRun): Api {
  const zt = ["zero-trust"];
  const body = (b: unknown) => ["--body", JSON.stringify(b ?? {})];
  const routes: [string, RegExp, (m: RegExpMatchArray, b: unknown) => string[]][] = [
    ["GET", /^\/access\/organizations$/, () => [...zt, "organization", "get"]],
    ["POST", /^\/access\/organizations$/, (_, b) => [...zt, "organization", "create", ...body(b)]],
    ["GET", /^\/access\/identity_providers$/, () => [...zt, "identity-providers", "list"]],
    [
      "POST",
      /^\/access\/identity_providers$/,
      (_, b) => [...zt, "identity-providers", "create", ...body(b)],
    ],
    ["GET", /^\/access\/policies$/, () => [...zt, "access", "policies", "list"]],
    ["POST", /^\/access\/policies$/, (_, b) => [...zt, "access", "policies", "create", ...body(b)]],
    [
      "PUT",
      /^\/access\/policies\/([\w-]+)$/,
      (m, b) => [...zt, "access", "policies", "update", m[1] ?? "", ...body(b)],
    ],
    ["GET", /^\/access\/apps$/, () => [...zt, "access", "applications", "list"]],
    ["POST", /^\/access\/apps$/, (_, b) => [...zt, "access", "applications", "create", ...body(b)]],
    [
      "PUT",
      /^\/access\/apps\/([\w-]+)$/,
      (m, b) => [...zt, "access", "applications", "update", m[1] ?? "", ...body(b)],
    ],
    [
      "POST",
      /^\/d1\/database\/([\w-]+)\/query$/,
      (m, b) => ["d1", "query", m[1] ?? "", ...body(b)],
    ],
  ];
  return async (method, path, b) => {
    for (const [verb, pattern, args] of routes) {
      const m = method === verb ? path.match(pattern) : null;
      if (!m) continue;
      const out = (await run(args(m, b))).trim();
      return out ? JSON.parse(out) : null;
    }
    throw new UnsupportedCall(method, path);
  };
}

/** A call cf has no command for (the account's workers.dev subdomain, for one). */
export class UnsupportedCall extends Error {
  constructor(method: string, path: string) {
    super(`cf has no command for ${method} ${path}`);
  }
}

/** Cloudflare's v4 API for one account with an API token, unwrapping `result`. */
export function cloudflareApi(account: string, token: string, fetcher: typeof fetch = fetch): Api {
  return async (method, path, body) => {
    const r = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await r.json().catch(() => ({}))) as {
      success?: boolean;
      result?: unknown;
      errors?: { code: number; message: string }[];
    };
    if (!r.ok || json.success === false) {
      const what = (json.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ");
      const hint =
        r.status === 403 || r.status === 401
          ? ` The API token needs ${PERMISSIONS} on this account.`
          : "";
      throw new Error(`${method} ${path}: ${r.status} ${what}.${hint}`);
    }
    return json.result;
  };
}
