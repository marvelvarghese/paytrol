import type { Env } from "../env.js";
import { splitecoFetcher } from "@saas/contracts/spliteco-fetch";
import { SPLITECO_PROVIDER_ID } from "@saas/contracts/auth";
import { errorResponse, validationError } from "../http.js";
import { buildStateCookie } from "../oauth/cookies.js";
import {
  STATE_TTL_MS,
  buildProviderRedirectUri,
  getStateSecret,
  isAllowedReturnTo,
  isLocalEnv,
} from "../oauth/config.js";
import { getConfiguredProvider, splitecoReady } from "../oauth/providers.js";
import { generateStateNonce, signState } from "../oauth/state.js";
import { buildAuthorizeUrl, discover, getSplitecoConfig, pkceChallenge, randomToken } from "../spliteco/oidc.js";

const START_RE = /^\/v1\/auth\/oauth\/([^/]+)\/start$/;

export interface HandleOAuthStartDeps {
  fetcher?: typeof fetch;
}

/**
 * GET /v1/auth/oauth/{provider}/start?return_to={consoleCallbackUrl}
 *
 * Begins an OAuth / OIDC login. For `spliteco`, runs OIDC code + PKCE (S256)
 * against SplitEco's discovery document. For legacy OAuth providers (GitHub,
 * Google), preserves the baseline flow.
 */
export async function handleOAuthStart(
  request: Request,
  env: Env,
  requestId: string,
  deps?: HandleOAuthStartDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const providerId = START_RE.exec(url.pathname)?.[1];
  if (!providerId) {
    return errorResponse("not_found", "Unknown OAuth provider", 404, requestId);
  }

  const stateSecret = getStateSecret(env);
  const redirectUri = buildProviderRedirectUri(env, providerId);

  if (providerId === SPLITECO_PROVIDER_ID) {
    const cfg = getSplitecoConfig(env);
    if (!cfg || !stateSecret || !redirectUri || !splitecoReady(env)) {
      return errorResponse("unsupported", "Sign in with SplitEco is not configured", 400, requestId);
    }

    const returnTo = url.searchParams.get("return_to");
    if (!returnTo || !isAllowedReturnTo(returnTo, env)) {
      return validationError(requestId, { return_to: ["A valid, allow-listed return_to is required"] });
    }

    let discovery;
    try {
      discovery = await discover(cfg, deps?.fetcher ?? splitecoFetcher<typeof fetch>(env));
    } catch {
      return new Response(null, {
        status: 302,
        headers: { location: `${returnTo}#error=provider_unavailable`, "cache-control": "no-store" },
      });
    }

    const nonce = generateStateNonce();
    const oidcNonce = randomToken();
    const verifier = randomToken();
    const state = await signState(
      { n: nonce, p: SPLITECO_PROVIDER_ID, r: returnTo, exp: Date.now() + STATE_TTL_MS, o: oidcNonce },
      stateSecret,
    );
    const authorizeUrl = buildAuthorizeUrl(discovery, {
      clientId: cfg.clientId,
      redirectUri,
      state,
      nonce: oidcNonce,
      codeChallenge: await pkceChallenge(verifier),
    });

    const headers = new Headers();
    headers.set("location", authorizeUrl);
    headers.set("cache-control", "no-store");
    headers.append(
      "set-cookie",
      buildStateCookie(`${nonce}.${verifier}`, { secure: !isLocalEnv(env), maxAgeSeconds: STATE_TTL_MS / 1000 }),
    );
    return new Response(null, { status: 302, headers });
  }

  const cfg = getConfiguredProvider(env, providerId);
  if (!cfg || !stateSecret || !redirectUri) {
    return errorResponse("unsupported", `OAuth provider '${providerId}' is not configured`, 400, requestId);
  }

  const returnTo = url.searchParams.get("return_to");
  if (!returnTo || !isAllowedReturnTo(returnTo, env)) {
    return validationError(requestId, { return_to: ["A valid, allow-listed return_to is required"] });
  }

  const nonce = generateStateNonce();
  const state = await signState(
    { n: nonce, p: providerId, r: returnTo, exp: Date.now() + STATE_TTL_MS },
    stateSecret,
  );
  const authorizeUrl = cfg.provider.buildAuthorizeUrl({ clientId: cfg.clientId, redirectUri, state });

  const headers = new Headers();
  headers.set("location", authorizeUrl);
  headers.set("cache-control", "no-store");
  headers.append(
    "set-cookie",
    buildStateCookie(nonce, { secure: !isLocalEnv(env), maxAgeSeconds: STATE_TTL_MS / 1000 }),
  );
  return new Response(null, { status: 302, headers });
}
