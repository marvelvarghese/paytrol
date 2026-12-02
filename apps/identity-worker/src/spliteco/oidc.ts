// Sign in with SplitEco (cookpool-on-spliteco SX-3, design §1): Cookpool is an
// OIDC relying party of SplitEco. Authorization code + PKCE (S256), a client
// secret sent as client_secret_basic, and an id token (ES256 or RS256) that is
// checked against SplitEco's JWKS: signature, iss, aud, exp and nonce.
//
// Everything about SplitEco comes from Env: SPLITECO_ISSUER (its api-edge
// origin), SPLITECO_CLIENT_ID and SPLITECO_CLIENT_SECRET. Endpoints come from
// `{issuer}/.well-known/openid-configuration`.

import type { Env } from "../env.js";

export const SPLITECO_SCOPE = "openid email profile splits.read splits.write splits.apps";

export interface SplitecoConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

export interface SplitecoDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
}

export interface SplitecoTokenSet {
  accessToken: string;
  refreshToken: string | null;
  /** When the access token stops working. */
  expiresAt: Date;
  scope: string;
  idToken: string | null;
}

/** A token endpoint refusal: `invalid_grant` means SplitEco no longer honours the grant. */
export class SplitecoTokenError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(`SplitEco token endpoint: ${code} (${status})`);
  }
}

export interface IdTokenClaims {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export type IdTokenFailure = "malformed" | "alg" | "key" | "signature" | "iss" | "aud" | "exp" | "nonce" | "sub";

/** The SplitEco client config, or null when any part is unset. */
export function getSplitecoConfig(env: Env): SplitecoConfig | null {
  const issuer = env.SPLITECO_ISSUER?.trim().replace(/\/+$/, "");
  const clientId = env.SPLITECO_CLIENT_ID?.trim();
  const clientSecret = env.SPLITECO_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) return null;
  try {
    new URL(issuer);
  } catch {
    return null;
  }
  return { issuer, clientId, clientSecret };
}

// ── encoding ─────────────────────────────────────────────────────────────────

function bytesToB64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson(s: string): unknown {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

/** 32 random bytes, base64url: a PKCE verifier or an OIDC nonce. */
export function randomToken(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return bytesToB64url(buf);
}

/** PKCE S256: base64url(SHA-256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return bytesToB64url(new Uint8Array(digest));
}

// ── discovery and keys ───────────────────────────────────────────────────────

const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const discoveryCache = new Map<string, { at: number; doc: SplitecoDiscovery }>();
const jwksCache = new Map<string, { at: number; keys: JsonWebKey[] }>();

/** Test hook: forget cached discovery documents and keys. */
export function resetSplitecoCaches(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

export async function discover(cfg: SplitecoConfig, fetcher: typeof fetch = fetch): Promise<SplitecoDiscovery> {
  const cached = discoveryCache.get(cfg.issuer);
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.doc;
  const res = await fetcher(`${cfg.issuer}/.well-known/openid-configuration`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`SplitEco discovery answered ${res.status}`);
  const doc = (await res.json()) as Partial<SplitecoDiscovery>;
  if (
    doc.issuer !== cfg.issuer ||
    typeof doc.authorization_endpoint !== "string" ||
    typeof doc.token_endpoint !== "string" ||
    typeof doc.jwks_uri !== "string"
  ) {
    throw new Error("SplitEco discovery document is not for this issuer");
  }
  discoveryCache.set(cfg.issuer, { at: Date.now(), doc: doc as SplitecoDiscovery });
  return doc as SplitecoDiscovery;
}

async function loadJwks(uri: string, fetcher: typeof fetch, force: boolean): Promise<JsonWebKey[]> {
  const cached = jwksCache.get(uri);
  if (!force && cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.keys;
  const res = await fetcher(uri, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`SplitEco JWKS answered ${res.status}`);
  const body = (await res.json()) as { keys?: JsonWebKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(uri, { at: Date.now(), keys });
  return keys;
}

// ── the flow ─────────────────────────────────────────────────────────────────

export function buildAuthorizeUrl(
  discovery: SplitecoDiscovery,
  input: { clientId: string; redirectUri: string; state: string; nonce: string; codeChallenge: string },
): string {
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", SPLITECO_SCOPE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function basicAuth(cfg: SplitecoConfig): string {
  return `Basic ${btoa(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`)}`;
}

async function tokenRequest(
  cfg: SplitecoConfig,
  discovery: SplitecoDiscovery,
  form: Record<string, string>,
  now: Date,
  fetcher: typeof fetch,
): Promise<SplitecoTokenSet> {
  const res = await fetcher(discovery.token_endpoint, {
    method: "POST",
    headers: {
      authorization: basicAuth(cfg),
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams(form).toString(),
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (!res.ok) {
    throw new SplitecoTokenError(typeof body.error === "string" ? body.error : "server_error", res.status);
  }
  if (typeof body.access_token !== "string" || !body.access_token) {
    throw new SplitecoTokenError("invalid_response", res.status);
  }
  const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
    expiresAt: new Date(now.getTime() + expiresIn * 1000),
    scope: typeof body.scope === "string" ? body.scope : "",
    idToken: typeof body.id_token === "string" ? body.id_token : null,
  };
}

export function exchangeCode(
  cfg: SplitecoConfig,
  discovery: SplitecoDiscovery,
  input: { code: string; redirectUri: string; codeVerifier: string; now: Date },
  fetcher: typeof fetch = fetch,
): Promise<SplitecoTokenSet> {
  return tokenRequest(
    cfg,
    discovery,
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    },
    input.now,
    fetcher,
  );
}

/** The refresh grant; SplitEco rotates both tokens. */
export function refreshTokens(
  cfg: SplitecoConfig,
  discovery: SplitecoDiscovery,
  refreshToken: string,
  now: Date,
  fetcher: typeof fetch = fetch,
): Promise<SplitecoTokenSet> {
  return tokenRequest(cfg, discovery, { grant_type: "refresh_token", refresh_token: refreshToken }, now, fetcher);
}

const CLOCK_SKEW_SECONDS = 60;

/** Verify SplitEco's id token: signature against its JWKS, then iss, aud, exp and nonce. */
export async function verifyIdToken(
  idToken: string,
  input: { cfg: SplitecoConfig; discovery: SplitecoDiscovery; nonce: string; now: Date },
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true; claims: IdTokenClaims } | { ok: false; reason: IdTokenFailure }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = b64urlJson(parts[0]!) as typeof header;
    payload = b64urlJson(parts[1]!) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload || typeof payload !== "object") return { ok: false, reason: "malformed" };
  const alg = header.alg;
  if (alg !== "ES256" && alg !== "RS256") return { ok: false, reason: "alg" };

  const pick = (keys: JsonWebKey[]) =>
    keys.find(
      (k) =>
        (alg === "ES256" ? k.kty === "EC" && k.crv === "P-256" : k.kty === "RSA") &&
        (typeof header.kid !== "string" || (k as { kid?: string }).kid === header.kid),
    );
  let jwk: JsonWebKey | undefined;
  try {
    jwk = pick(await loadJwks(input.discovery.jwks_uri, fetcher, false));
    // A key SplitEco rotated in since we cached: fetch once more.
    if (!jwk) jwk = pick(await loadJwks(input.discovery.jwks_uri, fetcher, true));
  } catch {
    return { ok: false, reason: "key" };
  }
  if (!jwk) return { ok: false, reason: "key" };

  let valid = false;
  try {
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const sig = b64urlToBytes(parts[2]!);
    if (alg === "ES256") {
      const key = await crypto.subtle.importKey(
        "jwk",
        { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } as JsonWebKey,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, signed);
    } else {
      const key = await crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: jwk.n, e: jwk.e } as JsonWebKey,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
      valid = await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, sig, signed);
    }
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: "signature" };

  if (payload.iss !== input.cfg.issuer) return { ok: false, reason: "iss" };
  const aud = payload.aud;
  const audOk = Array.isArray(aud) ? aud.includes(input.cfg.clientId) : aud === input.cfg.clientId;
  if (!audOk) return { ok: false, reason: "aud" };
  const nowSec = Math.floor(input.now.getTime() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_SECONDS <= nowSec) return { ok: false, reason: "exp" };
  if (payload.nonce !== input.nonce) return { ok: false, reason: "nonce" };
  if (typeof payload.sub !== "string" || !payload.sub) return { ok: false, reason: "sub" };

  const email = typeof payload.email === "string" && payload.email ? payload.email : null;
  const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : null;
  return {
    ok: true,
    claims: {
      sub: payload.sub,
      email,
      emailVerified: payload.email_verified === true || payload.email_verified === "true",
      name,
    },
  };
}

/** GET userinfo with the access token: a fallback when the id token carries no email. */
export async function fetchUserinfo(
  discovery: SplitecoDiscovery,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<{ sub: string; email: string | null; name: string | null } | null> {
  if (!discovery.userinfo_endpoint) return null;
  const res = await fetcher(discovery.userinfo_endpoint, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as Record<string, unknown>;
  if (typeof body.sub !== "string") return null;
  return {
    sub: body.sub,
    email: typeof body.email === "string" && body.email ? body.email : null,
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : null,
  };
}
