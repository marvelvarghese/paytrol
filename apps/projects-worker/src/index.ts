import type { Env } from "./env.js";
import { route } from "./router.js";
// Durable Object class for the REALTIME_HUB binding (one per Paytrol user).
export { RealtimeHub } from "./realtime/hub.js";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return route(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

// perf(db): reverted to per-request DB client (task 0134 connection reuse rolled back).
