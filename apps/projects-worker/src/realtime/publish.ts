import type { Env } from "../env.js";
import type { RealtimeEvent } from "./hub.js";

/**
 * Tell a set of Paytrol users that something changed (TSK-10, cloned from
 * SplitEco RT-2). Events are thin — what changed, in which group, by whom —
 * and the app re-reads through the API, so permissions and maths stay here.
 *
 * `userIds` are Paytrol user ids (the hub is keyed by them). Never throws.
 */
const MAX_RECIPIENTS = 60;

export async function publishTo(env: Env, userIds: Iterable<string>, event: RealtimeEvent): Promise<void> {
  const hub = env.REALTIME_HUB;
  if (!hub) return;
  const recipients = [...new Set(userIds)].filter((u) => typeof u === "string" && u.length > 0).slice(0, MAX_RECIPIENTS);
  if (recipients.length === 0) return;
  const started = Date.now();
  const results = await Promise.allSettled(recipients.map((u) => hub.get(hub.idFromName(u)).publish(event)));
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed) {
    console.warn(
      JSON.stringify({ level: "warn", msg: "paytrol.realtime.publish", type: event.type, recipients: recipients.length, failed, ms: Date.now() - started }),
    );
  }
}
