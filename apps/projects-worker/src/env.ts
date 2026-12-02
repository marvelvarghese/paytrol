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
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  CRON_SECRET?: string;
  ENVIRONMENT: string;
}
