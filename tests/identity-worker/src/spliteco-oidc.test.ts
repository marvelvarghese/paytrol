import { describe, it, expect } from "@jest/globals";
import { createEncryptionAdapter, openToken, sealToken } from "../../../apps/identity-worker/src/spliteco/encryption.js";
import {
  buildAuthorizeUrl,
  pkceChallenge,
  randomToken,
  SPLITECO_SCOPE,
  verifyIdToken,
  resetSplitecoCaches,
  type SplitecoConfig,
  type SplitecoDiscovery,
} from "../../../apps/identity-worker/src/spliteco/oidc.js";
import { getSplitecoAccessToken, storeSplitecoTokens } from "../../../apps/identity-worker/src/spliteco/tokens.js";
import type { SplitecoLink, SplitecoLinksRepository } from "@saas/db/identity";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj: unknown): string {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}

function makeMemoryLinks(): SplitecoLinksRepository & { disconnected: string[] } {
  const byUser = new Map<string, SplitecoLink>();
  const disconnected: string[] = [];
  return {
    disconnected,
    async getBySub(sub) {
      for (const link of byUser.values()) if (link.splitecoSub === sub) return link;
      return null;
    },
    async getByUserId(userId) {
      return byUser.get(userId) ?? null;
    },
    async upsert(input) {
      const link: SplitecoLink = {
        userId: input.userId,
        splitecoSub: input.splitecoSub,
        accessTokenEnc: input.accessTokenEnc,
        refreshTokenEnc: input.refreshTokenEnc,
        accessExpiresAt: input.accessExpiresAt,
        scope: input.scope,
        createdAt: input.now,
        updatedAt: input.now,
      };
      byUser.set(input.userId, link);
      return link;
    },
    async rotate(userId, previousAccessEnc, next) {
      const cur = byUser.get(userId);
      if (!cur || cur.accessTokenEnc !== previousAccessEnc) return false;
      byUser.set(userId, { ...cur, ...next, updatedAt: next.now });
      return true;
    },
    async disconnect(userId, now) {
      disconnected.push(userId);
      const cur = byUser.get(userId);
      if (cur) byUser.set(userId, { ...cur, accessTokenEnc: "", refreshTokenEnc: null, updatedAt: now });
    },
    async pairs(query) {
      const out: Array<{ userId: string; splitecoSub: string }> = [];
      for (const link of byUser.values()) {
        if (query.userIds?.includes(link.userId) || query.subs?.includes(link.splitecoSub)) {
          out.push({ userId: link.userId, splitecoSub: link.splitecoSub });
        }
      }
      return out;
    },
  };
}

describe("SplitEco OIDC & encrypted token custody", () => {
  it("encrypts and decrypts SplitEco tokens with AES-256-GCM", async () => {
    const adapter = await createEncryptionAdapter(TEST_KEY);
    expect(adapter).not.toBeNull();
    const sealed = await sealToken(adapter!, "spliteco-secret-token");
    expect(sealed).not.toContain("spliteco-secret-token");
    expect(await openToken(adapter!, sealed)).toBe("spliteco-secret-token");
    expect(await openToken(adapter!, "not-json")).toBeNull();
  });

  it("builds PKCE S256 authorize URL with SplitEco scopes", async () => {
    const verifier = randomToken();
    const challenge = await pkceChallenge(verifier);
    expect(challenge.length).toBeGreaterThan(30);
    const url = new URL(
      buildAuthorizeUrl(
        {
          issuer: "https://opensplit.example",
          authorization_endpoint: "https://opensplit.example/oauth/authorize",
          token_endpoint: "https://opensplit.example/oauth/token",
          jwks_uri: "https://opensplit.example/.well-known/jwks.json",
        },
        {
          clientId: "paytrol-client",
          redirectUri: "https://paytrol.example/v1/auth/oauth/spliteco/callback",
          state: "st_123",
          nonce: "nc_456",
          codeChallenge: challenge,
        },
      ),
    );
    expect(url.searchParams.get("scope")).toBe(SPLITECO_SCOPE);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("nonce")).toBe("nc_456");
  });

  it("verifies ES256 SplitEco ID token against JWKS and rejects bad nonce", async () => {
    resetSplitecoCaches();
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pubJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey & { kid?: string };
    pubJwk.kid = "kid-1";

    const now = new Date("2026-12-02T12:00:00Z");
    const header = b64urlJson({ alg: "ES256", kid: "kid-1", typ: "JWT" });
    const payload = b64urlJson({
      iss: "https://opensplit.example",
      aud: "paytrol-client",
      sub: "sub_user_1",
      email: "driver@paytrol.app",
      email_verified: true,
      name: "Marvel",
      nonce: "nonce-ok",
      exp: Math.floor(now.getTime() / 1000) + 600,
    });
    const sigBuf = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      pair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    const idToken = `${header}.${payload}.${b64url(new Uint8Array(sigBuf))}`;

    const cfg: SplitecoConfig = { issuer: "https://opensplit.example", clientId: "paytrol-client", clientSecret: "sec" };
    const discovery: SplitecoDiscovery = {
      issuer: cfg.issuer,
      authorization_endpoint: `${cfg.issuer}/authorize`,
      token_endpoint: `${cfg.issuer}/token`,
      jwks_uri: `${cfg.issuer}/jwks.json`,
    };
    const fetcher = (async () => new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 })) as unknown as typeof fetch;

    const ok = await verifyIdToken(idToken, { cfg, discovery, nonce: "nonce-ok", now }, fetcher);
    expect(ok).toEqual({
      ok: true,
      claims: { sub: "sub_user_1", email: "driver@paytrol.app", emailVerified: true, name: "Marvel" },
    });

    const badNonce = await verifyIdToken(idToken, { cfg, discovery, nonce: "wrong", now }, fetcher);
    expect(badNonce).toEqual({ ok: false, reason: "nonce" });
  });

  it("returns cached token when fresh and disconnects on invalid_grant refresh", async () => {
    resetSplitecoCaches();
    const cipher = (await createEncryptionAdapter(TEST_KEY))!;
    const links = makeMemoryLinks();
    const cfg: SplitecoConfig = { issuer: "https://opensplit.example", clientId: "paytrol-client", clientSecret: "sec" };
    const now = new Date("2026-12-02T12:00:00Z");

    await storeSplitecoTokens(
      { links, cipher },
      {
        userId: "u1",
        sub: "sub_1",
        tokens: {
          accessToken: "atk_fresh",
          refreshToken: "rtk_1",
          expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
          scope: SPLITECO_SCOPE,
          idToken: null,
        },
        now,
      },
    );

    const fresh = await getSplitecoAccessToken({ links, cipher, cfg, now: () => now }, "u1");
    expect(fresh.ok && fresh.accessToken).toBe("atk_fresh");

    const later = new Date(now.getTime() + 28 * 60 * 1000);
    const failFetcher = (async (input: string | URL) => {
      const s = String(input);
      if (s.includes("openid-configuration")) {
        return new Response(
          JSON.stringify({
            issuer: cfg.issuer,
            authorization_endpoint: `${cfg.issuer}/authorize`,
            token_endpoint: `${cfg.issuer}/token`,
            jwks_uri: `${cfg.issuer}/jwks.json`,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    }) as unknown as typeof fetch;

    const revoked = await getSplitecoAccessToken({ links, cipher, cfg, now: () => later, fetcher: failFetcher }, "u1");
    expect(revoked).toEqual({ ok: false, reason: "disconnected" });
    expect(links.disconnected).toEqual(["u1"]);
  });
});
