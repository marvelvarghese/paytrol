import type { RealtimeHub } from "./realtime/hub.js";

export interface Env {
  PLATFORM_DB?: D1Database;
  IDENTITY_WORKER?: Fetcher;
  MEMBERSHIP_WORKER?: Fetcher;
  POLICY_WORKER?: Fetcher;
  BILLING_WORKER?: Fetcher;
  /** Service binding to SplitEco api-edge (opensplit-api-edge-{stage,prod}). */
  SPLITECO_API?: Fetcher;
  SPLITECO_ISSUER?: string;
  SPLITECO_WEB_URL?: string;
  CRON_SECRET?: string;
  /** One live channel per Paytrol user (TSK-10 realtime). Unbound → no live updates. */
  REALTIME_HUB?: DurableObjectNamespace<RealtimeHub>;
  /** Runtime secret: the VAPID key pair as a P-256 JWK. Unset → no push, inbox only. */
  VAPID_PRIVATE_KEY?: string;
  /** VAPID contact, e.g. mailto:support@paytrol.app. */
  PUSH_SUBJECT?: string;
  ENVIRONMENT: string;
}
