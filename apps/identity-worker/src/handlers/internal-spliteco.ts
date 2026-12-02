// SplitEco tokens for sibling workers (cookpool-on-spliteco SX-3).
//
//   POST /v1/internal/spliteco/token        { userId: "usr_…" }
//     → { accessToken, expiresAt }   a valid SplitEco access token, refreshed when needed
//     → 401 unauthenticated          SplitEco refused the grant: the person's sessions ended
//     → 404 not_found                the person has no SplitEco link
//   POST /v1/internal/spliteco/disconnect   { userId: "usr_…" }
//     → { disconnected: true }       a worker saw SplitEco answer 401 with this
//                                    person's token: forget it, end their sessions
//
//   POST /v1/internal/spliteco/people       { userIds?, subs? } → { people: [{ userId, sub }] } (SX-4)
//
// Service-internal: reached over a service binding only. api-edge routes
// nothing under /v1/internal/.

import type { Env } from "../env.js";
import { splitecoFetcher } from "@saas/contracts/spliteco-fetch";
import type { SplitecoLinksRepository } from "@saas/db/identity";
import { createSqlExecutor } from "@saas/db/d1";
import { createSplitecoLinksRepository } from "@saas/db/identity";
import { errorResponse, successResponse, validationError } from "../http.js";
import { parseUserPublicId, userPublicId } from "../ids.js";
import { createEncryptionAdapter } from "../spliteco/encryption.js";
import { getSplitecoConfig } from "../spliteco/oidc.js";
import { disconnectSpliteco, getSplitecoAccessToken } from "../spliteco/tokens.js";

export interface InternalSplitecoDeps {
  links?: SplitecoLinksRepository;
  fetcher?: typeof fetch;
  now?: () => Date;
}

async function readUserId(request: Request): Promise<string | null> {
  try {
    const body = (await request.json()) as { userId?: unknown };
    return typeof body?.userId === "string" ? parseUserPublicId(body.userId) : null;
  } catch {
    return null;
  }
}

async function withLinks<T>(env: Env, deps: InternalSplitecoDeps | undefined, run: (links: SplitecoLinksRepository) => Promise<T>): Promise<T | null> {
  if (deps?.links) return run(deps.links);
  if (!env.PLATFORM_DB) return null;
  const executor = createSqlExecutor(env.PLATFORM_DB);
  try {
    return await run(createSplitecoLinksRepository(executor));
  } finally {
    await executor.dispose();
  }
}

export async function handleInternalSplitecoToken(
  request: Request,
  env: Env,
  requestId: string,
  deps?: InternalSplitecoDeps,
): Promise<Response> {
  const userId = await readUserId(request);
  if (!userId) return validationError(requestId, { userId: ["Must be a user id (usr_…)"] });
  const cfg = getSplitecoConfig(env);
  const cipher = await createEncryptionAdapter(env.SPLITECO_TOKEN_KEY);
  if (!cfg || !cipher) return errorResponse("unsupported", "Sign in with SplitEco is not configured", 503, requestId);

  const result = await withLinks(env, deps, (links) =>
    getSplitecoAccessToken({ links, cipher, cfg, now: deps?.now ?? (() => new Date()), fetcher: deps?.fetcher ?? splitecoFetcher<typeof fetch>(env) }, userId),
  );
  if (!result) return errorResponse("internal_error", "Service unavailable", 503, requestId);
  if (result.ok) {
    return successResponse({ accessToken: result.accessToken, expiresAt: result.expiresAt.toISOString() }, requestId, 200);
  }
  if (result.reason === "not_linked") return errorResponse("not_found", "No SplitEco link for this user", 404, requestId);
  if (result.reason === "disconnected") {
    return errorResponse("unauthenticated", "SplitEco disconnected Paytrol; the sessions have ended", 401, requestId);
  }
  return errorResponse("internal_error", "SplitEco is not reachable", 503, requestId);
}

export async function handleInternalSplitecoDisconnect(
  request: Request,
  env: Env,
  requestId: string,
  deps?: InternalSplitecoDeps,
): Promise<Response> {
  const userId = await readUserId(request);
  if (!userId) return validationError(requestId, { userId: ["Must be a user id (usr_…)"] });
  const done = await withLinks(env, deps, async (links) => {
    await disconnectSpliteco({ links, now: deps?.now ?? (() => new Date()) }, userId);
    return true;
  });
  if (!done) return errorResponse("internal_error", "Service unavailable", 503, requestId);
  return successResponse({ disconnected: true }, requestId, 200);
}

/**
 *   POST /v1/internal/spliteco/people   { userIds?: ["usr_…"], subs?: ["…"] }
 *     → { people: [{ userId: "usr_…", sub }] }   who is who, for the ids that have a link
 *
 * kitchen-worker (SX-4) reads a kitchen's people from its SplitEco group, keyed
 * on SplitEco subs, and needs the Paytrol user behind each (and back). At
 * most 200 ids in all; tokens are never read or returned.
 */
export async function handleInternalSplitecoPeople(
  request: Request,
  env: Env,
  requestId: string,
  deps?: InternalSplitecoDeps,
): Promise<Response> {
  let body: { userIds?: unknown; subs?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return validationError(requestId, { body: ["Must be a JSON object"] });
  }
  const strings = (v: unknown): string[] | null =>
    v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
  const userIds = strings(body.userIds);
  const subs = strings(body.subs);
  if (!userIds || !subs) return validationError(requestId, { body: ["userIds and subs must be arrays of strings"] });
  if (userIds.length + subs.length > 200) return validationError(requestId, { body: ["At most 200 ids"] });

  const uuids = userIds.map((id) => parseUserPublicId(id)).filter((id): id is string => id !== null);
  const pairs = await withLinks(env, deps, (links) => links.pairs({ userIds: uuids, subs }));
  if (!pairs) return errorResponse("internal_error", "Service unavailable", 503, requestId);
  return successResponse(
    { people: pairs.map((p) => ({ userId: userPublicId(p.userId), sub: p.splitecoSub })) },
    requestId,
    200,
  );
}
