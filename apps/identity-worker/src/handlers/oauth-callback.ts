import type { Env } from "../env.js";
import { splitecoFetcher } from "@saas/contracts/spliteco-fetch";
import { SPLITECO_PROVIDER_ID, type SplitecoCallbackError } from "@saas/contracts/auth";
import type { IdentityRepository, SplitecoLinksRepository } from "@saas/db/identity";
import { createSqlExecutor } from "@saas/db/d1";
import { createIdentityRepository, createSplitecoLinksRepository } from "@saas/db/identity";
import { createAuthService } from "../services/auth.js";
import { errorResponse } from "../http.js";
import { extractRequestContext } from "../request-context.js";
import { clearStateCookie, readStateCookie, splitStateCookie } from "../oauth/cookies.js";
import {
  buildProviderRedirectUri,
  getStateSecret,
  isAllowedReturnTo,
  isLocalEnv,
} from "../oauth/config.js";
import { getConfiguredProvider, type OAuthProvider } from "../oauth/providers.js";
import { verifyState } from "../oauth/state.js";
import { ensurePersonalOrg } from "../solo-mode.js";
import { createEncryptionAdapter } from "../spliteco/encryption.js";
import { discover, exchangeCode, fetchUserinfo, getSplitecoConfig, verifyIdToken } from "../spliteco/oidc.js";
import { storeSplitecoTokens } from "../spliteco/tokens.js";

const CALLBACK_RE = /^\/v1\/auth\/oauth\/([^/]+)\/callback$/;

export interface HandleOAuthCallbackDeps {
  repo?: IdentityRepository;
  links?: SplitecoLinksRepository;
  provider?: OAuthProvider;
  fetcher?: typeof fetch;
  now?: () => Date;
}

export async function handleOAuthCallback(
  request: Request,
  env: Env,
  requestId: string,
  deps?: HandleOAuthCallbackDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const providerId = CALLBACK_RE.exec(url.pathname)?.[1];
  const secure = !isLocalEnv(env);
  const now = deps?.now ?? (() => new Date());

  function redirectToConsole(returnTo: string, fragment: string): Response {
    const headers = new Headers();
    headers.set("location", `${returnTo}#${fragment}`);
    headers.set("cache-control", "no-store");
    headers.append("set-cookie", clearStateCookie(secure));
    return new Response(null, { status: 302, headers });
  }

  const stateSecret = getStateSecret(env);
  const stateParam = url.searchParams.get("state");
  if (!providerId || !stateSecret || !stateParam) {
    return errorResponse("bad_request", "Invalid OAuth callback", 400, requestId);
  }

  const state = await verifyState(stateParam, stateSecret, Date.now());
  if (!state || state.p !== providerId) {
    return errorResponse("bad_request", "Invalid or expired OAuth state", 400, requestId);
  }

  if (providerId === SPLITECO_PROVIDER_ID) {
    const fail = (returnTo: string, reason: SplitecoCallbackError) => redirectToConsole(returnTo, `error=${reason}`);
    const cookie = splitStateCookie(readStateCookie(request));
    if (!cookie || cookie.nonce !== state.n || !state.o) {
      return errorResponse("bad_request", "OAuth state verification failed", 400, requestId);
    }
    if (!isAllowedReturnTo(state.r, env)) {
      return errorResponse("bad_request", "Invalid OAuth return target", 400, requestId);
    }
    const providerError = url.searchParams.get("error");
    if (providerError) {
      return redirectToConsole(state.r, `error=${encodeURIComponent(providerError)}`);
    }
    const code = url.searchParams.get("code");
    if (!code) return fail(state.r, "missing_code");

    const cfg = getSplitecoConfig(env);
    const redirectUri = buildProviderRedirectUri(env, SPLITECO_PROVIDER_ID);
    const cipher = await createEncryptionAdapter(env.SPLITECO_TOKEN_KEY);
    if (!cfg || !redirectUri || !cipher) return fail(state.r, "provider_unavailable");

    let tokens;
    let claims;
    try {
      const fetcher = deps?.fetcher ?? splitecoFetcher<typeof fetch>(env);
      const discovery = await discover(cfg, fetcher);
      try {
        tokens = await exchangeCode(cfg, discovery, { code, redirectUri, codeVerifier: cookie.verifier, now: now() }, fetcher);
      } catch {
        return fail(state.r, "exchange_failed");
      }
      if (!tokens.idToken) return fail(state.r, "id_token_invalid");
      const verified = await verifyIdToken(tokens.idToken, { cfg, discovery, nonce: state.o, now: now() }, fetcher);
      if (!verified.ok) return fail(state.r, "id_token_invalid");
      claims = verified.claims;
      if (!claims.email) {
        const info = await fetchUserinfo(discovery, tokens.accessToken, fetcher);
        if (info && info.sub === claims.sub) claims = { ...claims, email: info.email, name: claims.name ?? info.name };
      }
    } catch {
      return fail(state.r, "oauth_failed");
    }

    if (!(deps?.repo && deps.links) && !env.PLATFORM_DB) return fail(state.r, "server_error");

    const executor = deps?.repo && deps.links ? null : createSqlExecutor(env.PLATFORM_DB!);
    try {
      const repo = deps?.repo ?? createIdentityRepository(executor!);
      const links = deps?.links ?? createSplitecoLinksRepository(executor!);
      const ctx = extractRequestContext(request, requestId);
      const auth = createAuthService({ repo, now, ctx });

      const existing = await links.getBySub(claims.sub);
      const resolved = await auth.resolveSplitecoUser({
        linkedUserId: existing?.userId ?? null,
        sub: claims.sub,
        email: claims.email,
        displayName: claims.name,
      });
      if ("error" in resolved) {
        return fail(state.r, resolved.error === "email_required" ? "email_required" : "server_error");
      }

      await storeSplitecoTokens({ links, cipher }, { userId: resolved.user.id, sub: claims.sub, tokens, now: now() });

      const session = await auth.issueSession(resolved.user, { method: "oidc", provider: SPLITECO_PROVIDER_ID });
      if ("error" in session) return fail(state.r, "server_error");

      await ensurePersonalOrg(env, requestId, session.user);

      const fragment =
        `token=${encodeURIComponent(session.token)}` +
        `&token_type=bearer` +
        `&expires_at=${encodeURIComponent(session.expiresAt.toISOString())}`;
      return redirectToConsole(state.r, fragment);
    } catch {
      return fail(state.r, "server_error");
    } finally {
      if (executor) await executor.dispose();
    }
  }

  // Legacy OAuth providers (GitHub, Google)
  const cookieNonce = readStateCookie(request);
  if (!cookieNonce || cookieNonce !== state.n) {
    return errorResponse("bad_request", "OAuth state verification failed", 400, requestId);
  }
  if (!isAllowedReturnTo(state.r, env)) {
    return errorResponse("bad_request", "Invalid OAuth return target", 400, requestId);
  }

  const providerError = url.searchParams.get("error");
  if (providerError) {
    return redirectToConsole(state.r, `error=${encodeURIComponent(providerError)}`);
  }

  const code = url.searchParams.get("code");
  if (!code) {
    return redirectToConsole(state.r, "error=missing_code");
  }

  const cfg = getConfiguredProvider(env, providerId);
  const redirectUri = buildProviderRedirectUri(env, providerId);
  if (!cfg || !redirectUri) {
    return redirectToConsole(state.r, "error=provider_unavailable");
  }
  const provider = deps?.provider ?? cfg.provider;

  let identity;
  try {
    const accessToken = await provider.exchangeCode({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri,
    });
    if (!accessToken) return redirectToConsole(state.r, "error=exchange_failed");
    identity = await provider.fetchIdentity(accessToken);
    if (!identity) return redirectToConsole(state.r, "error=identity_failed");
  } catch {
    return redirectToConsole(state.r, "error=oauth_failed");
  }

  if (!deps?.repo && !env.PLATFORM_DB) {
    return redirectToConsole(state.r, "error=server_error");
  }

  const executor = deps?.repo ? null : createSqlExecutor(env.PLATFORM_DB!);
  try {
    const repo = deps?.repo ?? createIdentityRepository(executor!);
    const ctx = extractRequestContext(request, requestId);
    const auth = createAuthService({ repo, now, ctx });

    const result = await auth.loginWithOAuth({
      provider: provider.id,
      subject: identity.subject,
      email: identity.email,
      emailVerified: identity.emailVerified,
      displayName: identity.displayName,
    });

    if ("error" in result) {
      return redirectToConsole(state.r, `error=${encodeURIComponent(result.error)}`);
    }

    await ensurePersonalOrg(env, requestId, result.user);

    const fragment =
      `token=${encodeURIComponent(result.token)}` +
      `&token_type=bearer` +
      `&expires_at=${encodeURIComponent(result.expiresAt.toISOString())}`;
    return redirectToConsole(state.r, fragment);
  } catch {
    return redirectToConsole(state.r, "error=server_error");
  } finally {
    if (executor) await executor.dispose();
  }
}
