// SplitEco tokens, kept server-side and encrypted (cookpool-on-spliteco SX-3).
//
// `getSplitecoAccessToken` is what other workers will call (through
// identity-worker's internal route): a valid SplitEco access token for a
// Cookpool user, refreshed when it is close to expiry. When SplitEco refuses
// (invalid_grant on refresh, or a 401 another worker saw), the person has
// disconnected Cookpool in SplitEco: the tokens are forgotten and every one of
// their Cookpool sessions ends.

import type { SplitecoLinksRepository } from "@saas/db/identity";
import type { EncryptionAdapter } from "./encryption.js";
import { openToken, sealToken } from "./encryption.js";
import {
  SplitecoTokenError,
  discover,
  refreshTokens,
  type SplitecoConfig,
  type SplitecoTokenSet,
} from "./oidc.js";

/** Refresh this long before the access token runs out. */
export const REFRESH_LEEWAY_MS = 5 * 60 * 1000;

export interface SplitecoTokenDeps {
  links: SplitecoLinksRepository;
  cipher: EncryptionAdapter;
  cfg: SplitecoConfig;
  now: () => Date;
  fetcher?: typeof fetch | undefined;
}

export type SplitecoAccessTokenResult =
  | { ok: true; accessToken: string; expiresAt: Date }
  /** not_linked: no SplitEco link; disconnected: SplitEco refused, sessions ended; unavailable: try later. */
  | { ok: false; reason: "not_linked" | "disconnected" | "unavailable" };

/** Store a fresh token set for a user (sign-in). */
export async function storeSplitecoTokens(
  deps: Pick<SplitecoTokenDeps, "links" | "cipher">,
  input: { userId: string; sub: string; tokens: SplitecoTokenSet; now: Date },
): Promise<void> {
  await deps.links.upsert({
    userId: input.userId,
    splitecoSub: input.sub,
    accessTokenEnc: await sealToken(deps.cipher, input.tokens.accessToken),
    refreshTokenEnc: input.tokens.refreshToken ? await sealToken(deps.cipher, input.tokens.refreshToken) : null,
    accessExpiresAt: input.tokens.expiresAt,
    scope: input.tokens.scope,
    now: input.now,
  });
}

/** SplitEco no longer honours this person's grant: forget the tokens, end their sessions. */
export async function disconnectSpliteco(deps: Pick<SplitecoTokenDeps, "links" | "now">, userId: string): Promise<void> {
  await deps.links.disconnect(userId, deps.now());
}

export async function getSplitecoAccessToken(deps: SplitecoTokenDeps, userId: string): Promise<SplitecoAccessTokenResult> {
  const link = await deps.links.getByUserId(userId);
  if (!link) return { ok: false, reason: "not_linked" };
  if (!link.accessTokenEnc) return { ok: false, reason: "disconnected" };

  const now = deps.now();
  if (link.accessExpiresAt.getTime() - now.getTime() > REFRESH_LEEWAY_MS) {
    const accessToken = await openToken(deps.cipher, link.accessTokenEnc);
    if (accessToken) return { ok: true, accessToken, expiresAt: link.accessExpiresAt };
  }

  const refreshToken = await openToken(deps.cipher, link.refreshTokenEnc);
  if (!refreshToken) {
    await disconnectSpliteco(deps, userId);
    return { ok: false, reason: "disconnected" };
  }

  let next: SplitecoTokenSet;
  try {
    const discovery = await discover(deps.cfg, deps.fetcher);
    next = await refreshTokens(deps.cfg, discovery, refreshToken, now, deps.fetcher);
  } catch (err) {
    if (err instanceof SplitecoTokenError && (err.code === "invalid_grant" || err.status === 401)) {
      await disconnectSpliteco(deps, userId);
      return { ok: false, reason: "disconnected" };
    }
    return { ok: false, reason: "unavailable" };
  }

  const accessTokenEnc = await sealToken(deps.cipher, next.accessToken);
  const stored = await deps.links.rotate(userId, link.accessTokenEnc, {
    accessTokenEnc,
    // SplitEco rotates the refresh token; keep the old one only if it sent none.
    refreshTokenEnc: next.refreshToken ? await sealToken(deps.cipher, next.refreshToken) : link.refreshTokenEnc,
    accessExpiresAt: next.expiresAt,
    scope: next.scope || link.scope,
    now,
  });
  if (!stored) {
    // A concurrent refresh won; its token is the one SplitEco now honours.
    const winner = await deps.links.getByUserId(userId);
    const token = winner ? await openToken(deps.cipher, winner.accessTokenEnc) : null;
    if (winner && token) return { ok: true, accessToken: token, expiresAt: winner.accessExpiresAt };
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, accessToken: next.accessToken, expiresAt: next.expiresAt };
}
