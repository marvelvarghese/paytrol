// SplitEco client for Paytrol (same hub-and-spoke contract as Cookpool).
//
// Reads a user's SplitEco access token from identity-worker over service
// binding, calls SplitEco through the SPLITECO_API service binding (to avoid
// Cloudflare 1042 same-account workers.dev fetches), and automatically
// disconnects Paytrol sessions when SplitEco answers 401.

import type { DetectedDashboardTrip, ExtractionConfidence } from "@saas/contracts/paytrol";
import { splitecoFetcher } from "@saas/contracts/spliteco-fetch";
import type { Env } from "../env.js";

export interface SplitecoOdometerScan {
  distanceKm: number;
  avgMileageKmpl: number;
  odometerKm: number | null;
  detectedTrips: DetectedDashboardTrip[];
  confidenceDistance: ExtractionConfidence;
  confidenceMileage: ExtractionConfidence;
  rawText: string;
}

export type SplitecoRole = "admin" | "member";

export interface SplitecoMember {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  role: SplitecoRole;
  joinedAt: string | null;
}

export interface SplitecoPaymentHandle {
  userId: string;
  upiId: string;
}

export interface SplitecoSettlementBody {
  groupId: string | null;
  fromUserId: string;
  toUserId: string;
  currency: string;
  amountCents: number;
  paymentMethod: "upi" | "cash" | "bank_transfer";
  note: string | null;
}

export interface SplitecoSettlementResult {
  id: string;
  settledAt: string;
}

export interface SplitecoGroup {
  id: string;
  orgId: string;
  name: string;
  type: string;
  archivedAt: string | null;
  members: SplitecoMember[];
}

export interface SplitecoExpense {
  id: string;
  groupId: string | null;
  amountCents: number;
  source: string | null;
  sourceRef: string | null;
  updatedAt: string;
  updatedBy: string | null;
  deletedAt: string | null;
  payers: Array<{ userId: string; paidCents: number }>;
  shares: Array<{ userId: string; owedCents: number }>;
}

export interface SplitecoGroupBalances {
  members: Array<{
    userId: string;
    displayName: string;
    balances: Array<{ currency: string; amountCents: number }>;
  }>;
  transfers: Array<{ fromUserId: string; toUserId: string; currency: string; amountCents: number }>;
}

export interface SplitecoHome {
  id: string;
  slug: string | null;
}

export interface SplitecoFuelExpenseBody {
  groupId: string | null;
  description: string;
  category: "transport";
  currency: string;
  amountCents: number;
  splitMethod: "itemized";
  payers: Array<{ userId: string; paidCents: number }>;
  participants: Array<{ userId: string; items: Array<{ label: string; amountCents: number }> }>;
  expenseDate: string;
  notes: string | null;
  status: "finalized";
  sourceRef: string;
}

export type SplitecoErrorKind =
  | "disconnected"
  | "not_linked"
  | "not_found"
  | "forbidden"
  /** 403 because Paytrol's SplitEco grant (delegation scope) doesn't cover the call. */
  | "scope"
  | "invalid"
  | "conflict"
  | "rate_limited"
  | "unavailable";

export interface SplitecoError {
  kind: SplitecoErrorKind;
  message: string;
}

export type SplitecoResult<T> = { ok: true; value: T } | { ok: false; error: SplitecoError };

export interface SplitecoSession {
  home(): Promise<SplitecoResult<SplitecoHome>>;
  listGroups(): Promise<SplitecoResult<SplitecoGroup[]>>;
  getGroup(groupId: string): Promise<SplitecoResult<SplitecoGroup>>;
  createGroup(name: string): Promise<SplitecoResult<SplitecoGroup>>;
  renameGroup(groupId: string, name: string): Promise<SplitecoResult<SplitecoGroup>>;
  addMember(groupId: string, member: { userId?: string; displayName: string; email?: string; role?: SplitecoRole }): Promise<SplitecoResult<SplitecoGroup>>;
  removeMember(groupId: string, splitecoUserId: string): Promise<SplitecoResult<SplitecoGroup>>;
  groupBalances(groupId: string): Promise<SplitecoResult<SplitecoGroupBalances>>;
  createExpense(body: SplitecoFuelExpenseBody, idempotencyKey: string): Promise<SplitecoResult<SplitecoExpense>>;
  getExpense(expenseId: string): Promise<SplitecoResult<SplitecoExpense>>;
  updateExpense(
    expenseId: string,
    body: Omit<SplitecoFuelExpenseBody, "groupId" | "status">,
    idempotencyKey: string,
  ): Promise<SplitecoResult<SplitecoExpense>>;
  deleteExpense(expenseId: string, idempotencyKey: string): Promise<SplitecoResult<SplitecoExpense>>;
  listPaymentHandles(): Promise<SplitecoResult<SplitecoPaymentHandle[]>>;
  createSettlement(body: SplitecoSettlementBody, idempotencyKey: string): Promise<SplitecoResult<SplitecoSettlementResult>>;
  /** POST /v1/organizations/{org}/splits/scan with hint: "odometer". */
  scanOdometer(imageBase64: string, mediaType: string): Promise<SplitecoResult<SplitecoOdometerScan | null>>;
  resolveSub(): Promise<string | null>;
}

const fail = <T>(kind: SplitecoErrorKind, message: string): SplitecoResult<T> => ({ ok: false, error: { kind, message } });

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object";
}

function parseMember(v: unknown): SplitecoMember | null {
  if (!isRecord(v) || typeof v.userId !== "string") return null;
  return {
    userId: v.userId,
    displayName: typeof v.displayName === "string" ? v.displayName : "",
    email: typeof v.email === "string" ? v.email : null,
    avatarUrl: typeof v.avatarUrl === "string" && v.avatarUrl ? v.avatarUrl : null,
    role: v.role === "admin" ? "admin" : "member",
    joinedAt: typeof v.joinedAt === "string" ? v.joinedAt : null,
  };
}

export function parseSplitecoGroup(v: unknown): SplitecoGroup | null {
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.name !== "string") return null;
  const members = Array.isArray(v.members) ? v.members.map(parseMember).filter((m): m is SplitecoMember => m !== null) : [];
  return {
    id: v.id,
    orgId: typeof v.orgId === "string" ? v.orgId : "",
    name: v.name,
    type: typeof v.type === "string" ? v.type : "other",
    archivedAt: typeof v.archivedAt === "string" ? v.archivedAt : null,
    members,
  };
}

export function parseSplitecoExpense(v: unknown): SplitecoExpense | null {
  if (!isRecord(v) || typeof v.id !== "string") return null;
  const s = (x: unknown): string | null => (typeof x === "string" ? x : null);
  return {
    id: v.id,
    groupId: s(v.groupId),
    amountCents: typeof v.amountCents === "number" ? v.amountCents : 0,
    source: s(v.source),
    sourceRef: s(v.sourceRef),
    updatedAt: s(v.updatedAt) ?? "",
    updatedBy: s(v.updatedBy),
    deletedAt: s(v.deletedAt),
    payers: (Array.isArray(v.payers) ? v.payers : []).flatMap((p) =>
      isRecord(p) && typeof p.userId === "string" && typeof p.paidCents === "number"
        ? [{ userId: p.userId, paidCents: p.paidCents }]
        : [],
    ),
    shares: (Array.isArray(v.shares) ? v.shares : []).flatMap((p) =>
      isRecord(p) && typeof p.userId === "string" && typeof p.owedCents === "number"
        ? [{ userId: p.userId, owedCents: p.owedCents }]
        : [],
    ),
  };
}

export function parseSplitecoBalances(v: unknown): SplitecoGroupBalances | null {
  if (!isRecord(v) || !Array.isArray(v.members)) return null;
  const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const amounts = (arr: unknown) =>
    (Array.isArray(arr) ? arr : []).flatMap((a) =>
      isRecord(a) && typeof a.currency === "string" && num(a.amountCents) !== null
        ? [{ currency: a.currency, amountCents: a.amountCents as number }]
        : [],
    );
  return {
    members: v.members.flatMap((m) =>
      isRecord(m) && typeof m.userId === "string"
        ? [{ userId: m.userId, displayName: typeof m.displayName === "string" ? m.displayName : "", balances: amounts(m.balances) }]
        : [],
    ),
    transfers: (Array.isArray(v.transfers) ? v.transfers : []).flatMap((t) =>
      isRecord(t) &&
      typeof t.fromUserId === "string" &&
      typeof t.toUserId === "string" &&
      typeof t.currency === "string" &&
      num(t.amountCents) !== null
        ? [{ fromUserId: t.fromUserId, toUserId: t.toUserId, currency: t.currency, amountCents: t.amountCents as number }]
        : [],
    ),
  };
}

function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function toKilometres(value: number, unit: unknown): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return roundDecimals(unit === "mi" ? value * 1.609344 : value, 1);
}

export function toKmPerLitre(value: number, unit: unknown): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  switch (unit) {
    case "l/100km":
      return roundDecimals(100 / value, 2);
    case "mpg":
    case "mpg_us":
      return roundDecimals(value * 0.425144, 2);
    case "mpg_uk":
      return roundDecimals(value * 0.354006, 2);
    default:
      return roundDecimals(value, 2);
  }
}

function confidenceFromScore(score: unknown): ExtractionConfidence {
  const n = typeof score === "number" && Number.isFinite(score) ? score : 0.5;
  if (n >= 0.8) return "high";
  if (n >= 0.5) return "medium";
  return "low";
}

const FROM_START_RE = /since\s*start|from\s*start|after\s*start|current\s*trip/i;

/** Parse SplitEco POST /splits/scan `{ scan }` odometer output into Paytrol dashboard readings. */
export function parseSplitecoOdometerScan(value: unknown): SplitecoOdometerScan | null {
  if (!isRecord(value) || value.kind !== "odometer" || !isRecord(value.odometer)) return null;
  const odo = value.odometer;
  const unit = typeof odo.unit === "string" ? odo.unit : "km";

  const detectedTrips: DetectedDashboardTrip[] = [];
  if (Array.isArray(odo.trips)) {
    for (const t of odo.trips) {
      if (isRecord(t) && typeof t.value === "number" && Number.isFinite(t.value) && t.value > 0) {
        const rawLabel = typeof t.label === "string" && t.label.trim() ? t.label.trim() : "Trip";
        const isFromStart = FROM_START_RE.test(rawLabel);
        detectedTrips.push({
          label: isFromStart ? "From start" : rawLabel,
          distanceKm: toKilometres(t.value, unit),
          isFromStart,
        });
      }
    }
  }
  // Put "From start" first if present so it's always the default selected reading
  const fromStart = detectedTrips.find((t) => t.isFromStart);
  const orderedTrips = fromStart
    ? [fromStart, ...detectedTrips.filter((t) => t !== fromStart)]
    : detectedTrips;

  const distanceKm = orderedTrips[0]?.distanceKm ?? 0;
  const odometerKm =
    typeof odo.reading === "number" && Number.isFinite(odo.reading) && odo.reading > 0
      ? toKilometres(odo.reading, unit)
      : null;

  let avgMileageKmpl = 0;
  if (isRecord(odo.economy) && typeof odo.economy.value === "number" && odo.economy.value > 0) {
    avgMileageKmpl = toKmPerLitre(odo.economy.value, odo.economy.unit);
  }

  const baseConf = confidenceFromScore(value.confidence);
  return {
    distanceKm,
    avgMileageKmpl,
    odometerKm,
    detectedTrips: orderedTrips,
    confidenceDistance: distanceKm > 0 ? baseConf : "low",
    confidenceMileage: avgMileageKmpl > 0 ? baseConf : "low",
    rawText: typeof value.summary === "string" ? value.summary : "",
  };
}

function kindForStatus(status: number): SplitecoErrorKind {
  if (status === 401) return "disconnected";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 400 || status === 422) return "invalid";
  if (status === 409 || status === 412) return "conflict";
  if (status === 429) return "rate_limited";
  return "unavailable";
}

async function readData(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body = (await res.json()) as { data?: unknown } | null;
    return isRecord(body?.data) ? body.data : null;
  } catch {
    return null;
  }
}

async function readError(res: Response): Promise<{ message: string; scope: boolean }> {
  try {
    const body = (await res.json()) as {
      error?: { code?: unknown; message?: unknown; details?: { reason?: unknown } };
    } | null;
    const message = typeof body?.error?.message === "string" ? body.error.message : `SplitEco answered ${res.status}`;
    const reason = typeof body?.error?.details?.reason === "string" ? body.error.details.reason : "";
    const code = typeof body?.error?.code === "string" ? body.error.code : "";
    // SplitEco refuses a delegated/partner token outside its scopes with
    // 403 forbidden + details.reason "scope" (delegation-scopes.ts).
    const scope = res.status === 403 && (/scope|delegat/i.test(reason) || /scope|delegat/i.test(code) || /\bscope\b|delegat/i.test(message));
    return { message, scope };
  } catch {
    return { message: `SplitEco answered ${res.status}`, scope: false };
  }
}

const ISOLATE_CACHE_TTL_MS = 10 * 60 * 1000;
const homeCache = new Map<string, { value: SplitecoHome; expiresAt: number }>();
const subCache = new Map<string, { value: string; expiresAt: number }>();

export function getCachedSplitecoOrgSlug(userId: string): string | null {
  const entry = homeCache.get(userId);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.value.slug;
}

export function createSpliteco(env: Env, requestId: string, fetcher?: typeof fetch) {
  const issuer = env.SPLITECO_ISSUER?.replace(/\/+$/, "") ?? "";
  const http: typeof fetch = fetcher ?? splitecoFetcher<typeof fetch>(env);

  return {
    as(userId: string): SplitecoSession {
      let tokenPromise: Promise<SplitecoResult<string>> | null = null;
      let homePromise: Promise<SplitecoResult<SplitecoHome>> | null = null;

      async function fetchToken(): Promise<SplitecoResult<string>> {
        if (!env.IDENTITY_WORKER) return fail("unavailable", "Identity worker is not bound");
        let res: Response;
        try {
          res = await env.IDENTITY_WORKER.fetch("http://identity-worker/v1/internal/spliteco/token", {
            method: "POST",
            headers: { "content-type": "application/json", "x-request-id": requestId },
            body: JSON.stringify({ userId }),
          });
        } catch {
          return fail("unavailable", "Identity worker is not reachable");
        }
        if (res.status === 401) return fail("disconnected", "SplitEco disconnected Paytrol");
        if (res.status === 404) return fail("not_linked", "No SplitEco account linked");
        if (!res.ok) return fail("unavailable", "Could not obtain SplitEco token");
        const data = await readData(res);
        return typeof data?.accessToken === "string" ? { ok: true, value: data.accessToken } : fail("unavailable", "Invalid token response");
      }

      async function disconnect(): Promise<void> {
        homeCache.delete(userId);
        subCache.delete(userId);
        tokenPromise = Promise.resolve(fail("disconnected", "SplitEco disconnected Paytrol"));
        try {
          await env.IDENTITY_WORKER?.fetch("http://identity-worker/v1/internal/spliteco/disconnect", {
            method: "POST",
            headers: { "content-type": "application/json", "x-request-id": requestId },
            body: JSON.stringify({ userId }),
          });
        } catch {
          // ignore
        }
      }

      function token(): Promise<SplitecoResult<string>> {
        tokenPromise ??= fetchToken();
        return tokenPromise;
      }

      async function call(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<SplitecoResult<Record<string, unknown>>> {
        if (!issuer) return fail("unavailable", "SplitEco is not configured");
        const t = await token();
        if (!t.ok) return t;
        let res: Response;
        try {
          res = await http(`${issuer}${path}`, {
            method,
            headers: {
              authorization: `Bearer ${t.value}`,
              accept: "application/json",
              "x-request-id": requestId,
              ...(body !== undefined ? { "content-type": "application/json" } : {}),
              ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
        } catch {
          return fail("unavailable", "SplitEco is not reachable");
        }
        if (res.status === 401) {
          await disconnect();
          return fail("disconnected", "SplitEco disconnected Paytrol");
        }
        if (!res.ok) {
          const err = await readError(res);
          return fail(err.scope ? "scope" : kindForStatus(res.status), err.message);
        }
        const data = await readData(res);
        return data ? { ok: true, value: data } : fail("unavailable", "Bad SplitEco answer");
      }

      function home(): Promise<SplitecoResult<SplitecoHome>> {
        if (!homePromise) {
          const cached = homeCache.get(userId);
          if (cached && cached.expiresAt > Date.now()) {
            homePromise = Promise.resolve({ ok: true, value: cached.value });
            return homePromise;
          }
          homePromise = (async (): Promise<SplitecoResult<SplitecoHome>> => {
            const r = await call("GET", "/v1/organizations");
            if (!r.ok) return r;
            const orgs = Array.isArray(r.value.organizations) ? r.value.organizations : [];
            const first = orgs.find((o): o is { id: string; slug?: unknown } => isRecord(o) && typeof o.id === "string");
            if (!first) return fail("not_found", "No SplitEco organization found");
            const val: SplitecoHome = {
              id: first.id,
              slug: typeof first.slug === "string" && first.slug ? first.slug : null,
            };
            homeCache.set(userId, { value: val, expiresAt: Date.now() + ISOLATE_CACHE_TTL_MS });
            return { ok: true, value: val };
          })();
        }
        return homePromise;
      }

      async function splits(method: string, rest: string, body?: unknown, idempotencyKey?: string) {
        const org = await home();
        if (!org.ok) return org;
        return call(method, `/v1/organizations/${encodeURIComponent(org.value.id)}/splits${rest}`, body, idempotencyKey);
      }

      async function groupCall(method: string, rest: string, body?: unknown): Promise<SplitecoResult<SplitecoGroup>> {
        const r = await splits(method, rest, body);
        if (!r.ok) return r;
        const g = parseSplitecoGroup(r.value.group);
        return g ? { ok: true, value: g } : fail("unavailable", "Bad SplitEco group response");
      }

      async function expenseCall(method: string, rest: string, body?: unknown, key?: string): Promise<SplitecoResult<SplitecoExpense>> {
        const r = await splits(method, rest, body, key);
        if (!r.ok) return r;
        const e = parseSplitecoExpense(r.value.expense);
        return e ? { ok: true, value: e } : fail("unavailable", "Bad SplitEco expense response");
      }

      const g = (id: string) => `/groups/${encodeURIComponent(id)}`;
      const e = (id: string) => `/expenses/${encodeURIComponent(id)}`;

      return {
        home,
        async listGroups() {
          const r = await splits("GET", "/groups");
          if (!r.ok) return r;
          const raw = Array.isArray(r.value.groups) ? r.value.groups : [];
          return {
            ok: true,
            value: raw
              .map(parseSplitecoGroup)
              .filter((x): x is SplitecoGroup => x !== null && x.archivedAt === null && x.type !== "personal"),
          };
        },
        getGroup: (id) => groupCall("GET", g(id)),
        createGroup: (name) => groupCall("POST", "/groups", { name }),
        renameGroup: (id, name) => groupCall("PATCH", g(id), { name }),
        addMember: (id, member) => groupCall("POST", `${g(id)}/members`, member),
        removeMember: (id, sub) => groupCall("DELETE", `${g(id)}/members/${encodeURIComponent(sub)}`),
        async groupBalances(id) {
          const r = await splits("GET", `${g(id)}/balances`);
          if (!r.ok) return r;
          const b = parseSplitecoBalances(r.value);
          return b ? { ok: true, value: b } : fail("unavailable", "Bad SplitEco balances response");
        },
        createExpense: (body, key) => expenseCall("POST", "/expenses", body, key),
        getExpense: (id) => expenseCall("GET", e(id)),
        updateExpense: (id, body, key) => expenseCall("PATCH", e(id), body, key),
        deleteExpense: (id, key) => expenseCall("DELETE", e(id), undefined, key),
        async listPaymentHandles() {
          const r = await splits("GET", "/payment-handles");
          if (!r.ok) return r;
          const raw = Array.isArray(r.value.handles) ? r.value.handles : [];
          const handles: SplitecoPaymentHandle[] = [];
          for (const h of raw) {
            if (isRecord(h) && typeof h.userId === "string" && typeof h.upiId === "string" && h.upiId.trim()) {
              handles.push({ userId: h.userId, upiId: h.upiId.trim() });
            }
          }
          return { ok: true, value: handles };
        },
        async createSettlement(body, key) {
          // SplitEco's settlement methods are upi | cash | bank (no "bank_transfer").
          const wire = { ...body, paymentMethod: body.paymentMethod === "bank_transfer" ? "bank" : body.paymentMethod };
          const r = await splits("POST", "/settlements", wire, key);
          if (!r.ok) return r;
          const stl = isRecord(r.value.settlement) ? r.value.settlement : null;
          if (!stl || typeof stl.id !== "string") return fail("unavailable", "Bad SplitEco settlement response");
          return {
            ok: true,
            value: {
              id: stl.id,
              settledAt: typeof stl.settledAt === "string" ? stl.settledAt : new Date().toISOString(),
            },
          };
        },
        async scanOdometer(imageBase64, mediaType) {
          const r = await splits("POST", "/scan", {
            image: imageBase64,
            mediaType: mediaType || "image/jpeg",
            hint: "odometer",
          });
          if (!r.ok) return r;
          return { ok: true, value: parseSplitecoOdometerScan(r.value.scan) };
        },
        async resolveSub() {
          const cached = subCache.get(userId);
          if (cached && cached.expiresAt > Date.now()) return cached.value;
          if (!env.IDENTITY_WORKER) return null;
          try {
            const res = await env.IDENTITY_WORKER.fetch("http://identity-worker/v1/internal/spliteco/people", {
              method: "POST",
              headers: { "content-type": "application/json", "x-request-id": requestId },
              body: JSON.stringify({ userIds: [userId] }),
            });
            if (!res.ok) return null;
            const data = await readData(res);
            const people = Array.isArray(data?.people) ? data.people : [];
            const match = people.find((p): p is { sub?: unknown } => isRecord(p) && typeof p.sub === "string");
            const sub = match ? String(match.sub) : null;
            if (sub) subCache.set(userId, { value: sub, expiresAt: Date.now() + ISOLATE_CACHE_TTL_MS });
            return sub;
          } catch {
            return null;
          }
        },
      };
    },
  };
}
