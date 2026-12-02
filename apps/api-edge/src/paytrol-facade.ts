import type { Env } from "./env.js";
import { errorResponse, withEdgeTimings } from "./http.js";
import { resolveActor } from "./resolve-actor.js";
import { createTimings } from "@saas/contracts/timing";

const PAYTROL_PREFIX = "/v1/paytrol/";

const FORWARDED_HEADERS = [
  "content-type",
  "content-length",
  "accept",
  "authorization",
  "x-request-id",
  "traceparent",
  "idempotency-key",
];

export function isPaytrolRoute(pathname: string): boolean {
  return pathname.startsWith(PAYTROL_PREFIX);
}

export async function handlePaytrolRoute(
  request: Request,
  env: Env,
  requestId: string,
  pathname: string,
): Promise<Response> {
  if (!env.PROJECTS_WORKER) {
    return errorResponse("internal_error", "Paytrol service unavailable", 503, requestId);
  }

  const timings = createTimings();
  const endTotal = timings.start("edge_total");
  const headers = new Headers();
  headers.set("x-request-id", requestId);
  const url = new URL(request.url);
  headers.set("x-public-origin", url.origin);

  const isCronCleanup = pathname === "/v1/paytrol/retention/cleanup";
  if (!isCronCleanup) {
    if (!env.IDENTITY_WORKER) {
      return errorResponse("internal_error", "Authentication service unavailable", 503, requestId);
    }
    const sessionResult = await timings.measure("edge_auth", () => resolveActor(request, env, requestId));
    if ("error" in sessionResult) {
      return sessionResult.error;
    }
    headers.set("x-actor-subject-id", sessionResult.subjectId);
    headers.set("x-actor-subject-type", sessionResult.subjectType);
    headers.set("x-actor-email", sessionResult.email);
  }

  for (const name of FORWARDED_HEADERS) {
    if (name === "x-request-id") continue;
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const target = new URL(pathname + url.search, "https://projects.internal");
  const init: RequestInit = {
    method: request.method,
    headers,
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }

  try {
    const downstream = await timings.measure("edge_downstream", () => env.PROJECTS_WORKER!.fetch(target.toString(), init));
    const res = new Response(downstream.body, {
      status: downstream.status,
      headers: downstream.headers,
    });
    endTotal();
    return withEdgeTimings(res, requestId, "edge.paytrol", timings);
  } catch {
    return errorResponse("internal_error", "Paytrol service unavailable", 503, requestId);
  }
}
