// Server-to-server calls to SplitEco.
//
// SplitEco's Workers live on the same Cloudflare account as Paytrol's, and
// Cloudflare refuses a Worker's fetch of another same-account Worker's
// workers.dev URL (error 1042). So a deployed Worker reaches SplitEco through
// its SPLITECO_API service binding (script opensplit-api-edge-<env>). The
// request keeps its full URL — SPLITECO_ISSUER's origin and the real path — so
// SplitEco routes and builds its answers exactly as for a public caller.
//
// Unbound (local dev, tests without a fake binding): plain global fetch.

declare const Request: new (input: unknown, init?: unknown) => unknown;
declare function fetch(input: unknown, init?: unknown): Promise<unknown>;

export interface SplitecoBinding {
  fetch(request: never): Promise<unknown>;
}

export interface SplitecoFetchEnv {
  SPLITECO_API?: SplitecoBinding | undefined;
}

export function splitecoFetch<R = unknown>(env: SplitecoFetchEnv, input: unknown, init?: unknown): Promise<R> {
  const bound = env.SPLITECO_API;
  if (bound) return bound.fetch(new Request(input, init) as never) as Promise<R>;
  return fetch(input, init) as Promise<R>;
}

export function splitecoFetcher<F extends (input: never, init?: never) => Promise<unknown>>(env: SplitecoFetchEnv): F {
  return ((input: unknown, init?: unknown) => splitecoFetch(env, input, init)) as unknown as F;
}
