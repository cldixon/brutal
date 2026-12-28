/**
 * Cloudflare Access's token, checked by the Worker (after Tempra's worker/src/access.ts). Access
 * covers one path of an instance, `/sign-in/access`: it signs the person in at the edge and sends
 * the request on with `Cf-Access-Jwt-Assertion`. The Worker checks that token itself before
 * trusting the email in it, so a request that did not come through the application (none made, a
 * wrong one, or a forged header) gets nothing: RS256 against the team's published keys, the
 * application's audience tag, the team as issuer, and the times. Who may come in is the caller's
 * rule (signin.ts). Free of Worker APIs.
 */

export interface AccessApp {
  /** The Zero Trust team domain, e.g. acme.cloudflareaccess.com. */
  team: string;
  /** The Access application's audience tag. */
  aud: string;
}

/** The header Access puts its token in (its cookie is not guaranteed to reach the origin). */
export const ACCESS_HEADER = "Cf-Access-Jwt-Assertion";

/** The team's signing keys, as `https://<team>/cdn-cgi/access/certs` publishes them. */
export type KeySource = (team: string, fresh: boolean) => Promise<JsonWebKey[]>;

export type Verdict = { ok: true; email: string } | { ok: false; why: string };

const decoder = new TextDecoder();

function b64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function json(part: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(decoder.decode(b64url(part)));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Verifies an Access token for this application; the email it proves, lower-cased. */
export async function verifyAccessToken(
  token: string | null,
  app: AccessApp,
  keys: KeySource,
  now = Date.now(),
): Promise<Verdict> {
  if (!app.team || !app.aud) return { ok: false, why: "not configured" };
  if (!token) return { ok: false, why: "no token" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, why: "malformed" };
  const [h = "", p = "", s = ""] = parts;
  const header = json(h);
  const payload = json(p);
  if (!header || !payload) return { ok: false, why: "malformed" };
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    return { ok: false, why: "unexpected algorithm" };
  }
  const signed = new TextEncoder().encode(`${h}.${p}`);
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = b64url(s);
  } catch {
    return { ok: false, why: "malformed" };
  }
  // The keys rotate (every 6 weeks, the old one valid 7 days more): an unknown key id fetches
  // them afresh once.
  let jwk = (await keys(app.team, false)).find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) {
    jwk = (await keys(app.team, true)).find((k) => (k as { kid?: string }).kid === header.kid);
  }
  if (!jwk) return { ok: false, why: "unknown key" };
  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed);
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, why: "bad signature" };
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(app.aud)) return { ok: false, why: "wrong audience" };
  if (payload.iss !== `https://${app.team}`) return { ok: false, why: "wrong issuer" };
  const secs = now / 1000;
  if (typeof payload.exp !== "number" || payload.exp <= secs) return { ok: false, why: "expired" };
  if (typeof payload.nbf === "number" && payload.nbf > secs + 60) {
    return { ok: false, why: "not yet valid" };
  }
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) {
    return { ok: false, why: "no email" };
  }
  return { ok: true, email };
}

/** How long a fetch of the team's keys stands before another, even for an unknown key id. */
export const KEYS_REFRESH_COOLDOWN_MS = 30_000;

/**
 * The team's keys over the network, kept for 10 minutes per isolate. An unknown key id asks for
 * them afresh, but at most once every 30 s: a stream of tokens with made-up ids cannot make the
 * Worker fetch the certs on each request. Until then it answers with the keys it has, so such a
 * token still fails (closed) as an unknown key.
 */
export function fetchedKeys(
  fetcher: (url: string) => Promise<Response> = (url) => fetch(url),
  clock: () => number = Date.now,
): KeySource {
  let cached: { team: string; keys: JsonWebKey[]; at: number } | null = null;
  let tried: { team: string; at: number } | null = null;
  return async (team, fresh) => {
    const now = clock();
    const have = cached?.team === team ? cached : null;
    if (!fresh && have && now - have.at < 600_000) return have.keys;
    if (tried?.team === team && now - tried.at < KEYS_REFRESH_COOLDOWN_MS) return have?.keys ?? [];
    tried = { team, at: now };
    const r = await fetcher(`https://${team}/cdn-cgi/access/certs`).catch(() => null);
    if (!r?.ok) return have?.keys ?? [];
    const body = (await r.json().catch(() => ({}))) as { keys?: JsonWebKey[] };
    cached = { team, keys: body.keys ?? [], at: now };
    return cached.keys;
  };
}

/** Where signing out of Access goes: the team's logout, which ends its session for every app. */
export const accessLogoutUrl = (team: string) => `https://${team}/cdn-cgi/access/logout`;
