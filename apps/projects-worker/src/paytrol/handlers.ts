// HTTP handlers for all /v1/paytrol/* endpoints in projects-worker.

import type {
  FuelType,
  PaytrolBalancesResponse,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolSettlement,
  PaytrolTrip,
  PaytrolTripParticipant,
  PaytrolVehicle,
  SettlementMethod,
  SplitMode,
} from "@saas/contracts/paytrol";
import type { Env } from "../env.js";
import { errorResponse, successResponse } from "../http.js";
import {
  cleanTripDate,
  cleanTripName,
  computePaytrolGroupBalances,
  computeTripCost,
  splitByDistances,
  splitByPercentages,
  splitEqually,
  toMinorUnits,
  type PaytrolBalanceSettlementInput,
  type PaytrolBalanceTripInput,
} from "./money.js";
import {
  createSpliteco,
  getCachedSplitecoOrgSlug,
  type SplitecoError,
  type SplitecoFuelExpenseBody,
  type SplitecoGroup,
  type SplitecoSession,
} from "./spliteco-client.js";
import {
  handleNotificationRoute,
  isNotificationPath,
  notifyMemberAdded,
  notifyPayment,
  notifyTrip,
  publishToSubs,
  type TripLike,
} from "./notifications.js";

let trackedGroupsTableEnsured = false;
let vehiclesTableEnsured = false;
let settlementsTableEnsured = false;

export interface PaytrolActor {
  userId: string;
  email: string;
  displayName: string;
}

const PHOTO_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_SCAN_LIMIT = 60;
const DAILY_ATTEMPT_LIMIT = 240;

function randomId(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
  return `${prefix}_${hex}`;
}

function mapSplitecoError(err: SplitecoError, requestId: string): Response {
  switch (err.kind) {
    case "disconnected":
      return errorResponse("spliteco_disconnected", err.message, 401, requestId);
    case "not_linked":
      return errorResponse("spliteco_not_linked", err.message, 412, requestId);
    case "forbidden":
      return errorResponse("forbidden", err.message, 403, requestId);
    case "scope":
      return errorResponse("spliteco_scope", err.message, 403, requestId);
    case "not_found":
      return errorResponse("not_found", err.message, 404, requestId);
    case "invalid":
      return errorResponse("validation_failed", err.message, 400, requestId);
    case "conflict":
      return errorResponse("conflict", err.message, 409, requestId);
    case "rate_limited":
      return errorResponse("rate_limited", err.message, 429, requestId);
    default:
      return errorResponse("service_unavailable", err.message, 503, requestId);
  }
}

function mapGroup(g: SplitecoGroup): PaytrolGroup {
  return {
    id: g.id,
    orgId: g.orgId,
    name: g.name,
    type: g.type,
    members: g.members.map((m) => ({
      userId: m.userId,
      displayName: m.displayName || m.email || "Member",
      email: m.email,
      avatarUrl: m.avatarUrl ?? null,
      role: m.role,
      isPlaceholder: m.userId.startsWith("frn_"),
    })),
  };
}

function buildFuelExpenseBody(input: {
  tripId: string;
  groupId: string | null;
  name: string | null;
  tripDate: string | null;
  currency: string;
  distanceKm: number;
  avgMileageKmpl: number;
  fuelPricePerLiter: number;
  fuelUsedLiters: number;
  totalCost: number;
  creatorSub: string;
  participants: PaytrolTripParticipant[];
}): SplitecoFuelExpenseBody {
  const label = input.name
    ? `Fuel: ${input.name}`
    : `Fuel split (${input.distanceKm} km @ ${input.avgMileageKmpl} km/L)`;
  const totalCents = toMinorUnits(input.totalCost);
  const notes = `${input.distanceKm} km ÷ ${input.avgMileageKmpl} km/L = ${input.fuelUsedLiters} L × ${input.fuelPricePerLiter}/L`;
  const expenseDate = input.tripDate || new Date().toISOString().slice(0, 10);

  return {
    groupId: input.groupId,
    description: label,
    category: "transport",
    currency: input.currency || "INR",
    amountCents: totalCents,
    splitMethod: "itemized",
    payers: [{ userId: input.creatorSub, paidCents: totalCents }],
    participants: input.participants.map((p) => ({
      userId: p.sub,
      items: [
        {
          label: p.customKm ? `Fuel share (${p.customKm} km)` : "Fuel share",
          amountCents: toMinorUnits(p.shareAmount),
        },
      ],
    })),
    expenseDate,
    notes,
    status: "finalized",
    sourceRef: input.tripId,
  };
}

function parseFuelType(v: unknown): FuelType | null {
  return v === "petrol" || v === "diesel" || v === "electric" ? v : null;
}

function rowToVehicle(row: Record<string, unknown>): PaytrolVehicle {
  return {
    id: String(row.id),
    name: String(row.name || "My Vehicle"),
    fuelType: parseFuelType(row.fuel_type) ?? "petrol",
    defaultMileage: Number(row.default_mileage ?? 0),
    defaultPrice: Number(row.default_price ?? 0),
    isDefault: Number(row.is_default ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToTrip(row: Record<string, unknown>, apiOrigin: string): PaytrolTrip {
  let participants: PaytrolTripParticipant[] = [];
  try {
    const parsed = JSON.parse(String(row.participants_json ?? "[]"));
    if (Array.isArray(parsed)) participants = parsed as PaytrolTripParticipant[];
  } catch {
    participants = [];
  }
  const photoId = typeof row.photo_id === "string" && row.photo_id ? row.photo_id : null;
  return {
    id: String(row.id),
    creatorUid: String(row.creator_uid),
    creatorSub: String(row.creator_sub),
    creatorName: String(row.creator_name),
    splitecoGroupId: typeof row.spliteco_group_id === "string" && row.spliteco_group_id ? row.spliteco_group_id : null,
    splitecoGroupName: String(row.spliteco_group_name || "Direct split"),
    splitecoExpenseId: typeof row.spliteco_expense_id === "string" ? row.spliteco_expense_id : null,
    changedInSpliteco: Number(row.changed_in_spliteco ?? 0) === 1,
    name: typeof row.name === "string" && row.name ? row.name : null,
    tripDate: typeof row.trip_date === "string" && row.trip_date ? row.trip_date : null,
    photoUrl: photoId ? `${apiOrigin}/v1/paytrol/photos/${encodeURIComponent(photoId)}` : null,
    distanceKm: Number(row.distance_km),
    avgMileageKmpl: Number(row.avg_mileage_kmpl),
    fuelPricePerLiter: Number(row.fuel_price_per_l),
    fuelUsedLiters: Number(row.fuel_used_liters),
    totalCost: Number(row.total_cost),
    splitMode: row.split_mode === "custom" ? "custom" : row.split_mode === "distance" ? "distance" : "equal",
    participants,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** The trip as the notifier needs it, from a paytrol_trips row. */
function tripLikeFromRow(row: Record<string, unknown>): TripLike {
  let participants: TripLike["participants"] = [];
  try {
    const raw = JSON.parse(String(row.participants_json ?? "[]")) as unknown;
    if (Array.isArray(raw)) {
      participants = raw.flatMap((p) =>
        p && typeof p === "object" && typeof (p as { sub?: unknown }).sub === "string"
          ? [{ sub: (p as { sub: string }).sub, shareAmount: Number((p as { shareAmount?: unknown }).shareAmount ?? 0) }]
          : [],
      );
    }
  } catch {
    participants = [];
  }
  const groupId = typeof row.spliteco_group_id === "string" && row.spliteco_group_id ? row.spliteco_group_id : null;
  return {
    id: String(row.id),
    name: typeof row.name === "string" && row.name ? row.name : null,
    distanceKm: Number(row.distance_km ?? 0),
    totalCost: Number(row.total_cost ?? 0),
    currency: null,
    groupId,
    groupName: groupId && typeof row.spliteco_group_name === "string" ? row.spliteco_group_name : null,
    participants,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function ensureProfile(db: D1Database, actor: PaytrolActor, splitecoSub: string | null): Promise<Record<string, unknown>> {
  const existing = await db
    .prepare("SELECT * FROM paytrol_profiles WHERE user_id = ?")
    .bind(actor.userId)
    .first<Record<string, unknown>>();
  if (existing) {
    if (splitecoSub && existing.spliteco_sub !== splitecoSub) {
      const now = new Date().toISOString();
      await db
        .prepare("UPDATE paytrol_profiles SET spliteco_sub = ?, updated_at = ? WHERE user_id = ?")
        .bind(splitecoSub, now, actor.userId)
        .run();
      existing.spliteco_sub = splitecoSub;
      existing.updated_at = now;
    }
    return existing;
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO paytrol_profiles
       (user_id, spliteco_sub, email, display_name, photo_url, default_fuel_type, currency, last_fuel_price, default_group_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, 'petrol', 'INR', 0, NULL, ?, ?)`,
    )
    .bind(actor.userId, splitecoSub, actor.email, actor.displayName, now, now)
    .run();
  return {
    user_id: actor.userId,
    spliteco_sub: splitecoSub,
    email: actor.email,
    display_name: actor.displayName,
    photo_url: null,
    default_fuel_type: "petrol",
    currency: "INR",
    last_fuel_price: 0,
    default_group_id: null,
    created_at: now,
    updated_at: now,
  };
}

function toProfileDto(
  row: Record<string, unknown>,
  env: Env,
  splitecoHomeOrgSlug: string | null,
): PaytrolProfile {
  const sub = typeof row.spliteco_sub === "string" && row.spliteco_sub ? row.spliteco_sub : null;
  return {
    userId: String(row.user_id),
    splitecoSub: sub,
    email: String(row.email),
    displayName: String(row.display_name),
    photoUrl: typeof row.photo_url === "string" ? row.photo_url : null,
    defaultFuelType: parseFuelType(row.default_fuel_type) ?? "petrol",
    currency: String(row.currency || "INR"),
    lastFuelPrice: Number(row.last_fuel_price ?? 0),
    defaultGroupId: typeof row.default_group_id === "string" && row.default_group_id ? row.default_group_id : null,
    splitecoConnected: Boolean(sub),
    splitecoWebUrl: env.SPLITECO_WEB_URL?.replace(/\/+$/, "") ?? null,
    splitecoHomeOrgSlug,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function handlePaytrolRoute(
  request: Request,
  env: Env,
  requestId: string,
  actor: PaytrolActor | null,
  pathname: string,
  deps?: {
    spliteco?: SplitecoSession;
    fetcher?: typeof fetch;
    /** ctx.waitUntil, so notifications/realtime run after the response. */
    waitUntil?: (promise: Promise<unknown>) => void;
  },
): Promise<Response> {
  // Retention cleanup uses CRON_SECRET rather than user session
  if (pathname === "/v1/paytrol/retention/cleanup") {
    if (request.method !== "POST" && request.method !== "GET") {
      return errorResponse("unsupported", "Method not allowed", 405, requestId);
    }
    const secret = env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
      return errorResponse("forbidden", "Forbidden", 403, requestId);
    }
    if (!env.PLATFORM_DB) return errorResponse("internal_error", "Database unavailable", 503, requestId);
    const nowIso = new Date().toISOString();
    const expired = await env.PLATFORM_DB.prepare("DELETE FROM paytrol_photos WHERE expires_at <= ?").bind(nowIso).run();
    const cutoff = new Date(Date.now() - PHOTO_RETENTION_MS).toISOString();
    await env.PLATFORM_DB.prepare("UPDATE paytrol_trips SET photo_id = NULL WHERE photo_id IS NOT NULL AND created_at < ?")
      .bind(cutoff)
      .run();
    return successResponse({ cleaned: expired.meta?.changes ?? 0 }, requestId, 200);
  }

  if (!actor) {
    return errorResponse("unauthenticated", "Authentication required", 401, requestId);
  }
  if (!env.PLATFORM_DB) {
    return errorResponse("internal_error", "Database unavailable", 503, requestId);
  }

  const db = env.PLATFORM_DB;
  const spliteco = deps?.spliteco ?? createSpliteco(env, requestId, deps?.fetcher).as(actor.userId);
  const publicApiBase = request.headers.get("x-public-origin")?.replace(/\/+$/, "") || "";

  // Side effects after a successful write (notifications, push, realtime):
  // never fail the main request. With ctx.waitUntil they run after the
  // response; without it (tests) they are awaited but still swallowed.
  const afterWrite = async (label: string, work: () => Promise<unknown>): Promise<void> => {
    const run = (async () => {
      try {
        await work();
      } catch (err) {
        console.warn(`paytrol: ${label} failed`, err);
      }
    })();
    if (deps?.waitUntil) deps.waitUntil(run);
    else await run;
  };
  const notifyActor = { userId: actor.userId, displayName: actor.displayName };

  // ── Notifications, push, reminders (TSK-10) ──────────────────
  if (isNotificationPath(pathname)) {
    return handleNotificationRoute(request, env, db, pathname, notifyActor, spliteco, requestId);
  }

  // ── Profile ──────────────────────────────────────────────────
  if (pathname === "/v1/paytrol/profile") {
    if (request.method === "GET") {
      let row = await ensureProfile(db, actor, null);
      if (!row.spliteco_sub) {
        const sub = await spliteco.resolveSub();
        if (sub) row = await ensureProfile(db, actor, sub);
      }
      return successResponse(
        { profile: toProfileDto(row, env, getCachedSplitecoOrgSlug(actor.userId)) },
        requestId,
        200,
      );
    }
    if (request.method === "POST" || request.method === "PATCH") {
      let row = await ensureProfile(db, actor, null);
      if (!row.spliteco_sub) {
        const sub = await spliteco.resolveSub();
        if (sub) row = await ensureProfile(db, actor, sub);
      }
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }
      const displayName =
        typeof body.displayName === "string" && body.displayName.trim()
          ? body.displayName.trim().slice(0, 80)
          : String(row.display_name);
      const defaultFuelType = parseFuelType(body.defaultFuelType) ?? (parseFuelType(row.default_fuel_type) ?? "petrol");
      const currency =
        typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
          ? body.currency.trim().toUpperCase()
          : String(row.currency || "INR");
      const lastFuelPrice =
        body.lastFuelPrice !== undefined && Number.isFinite(Number(body.lastFuelPrice)) && Number(body.lastFuelPrice) >= 0
          ? Number(body.lastFuelPrice)
          : Number(row.last_fuel_price ?? 0);
      const defaultGroupId =
        body.defaultGroupId === null
          ? null
          : typeof body.defaultGroupId === "string" && body.defaultGroupId.trim()
            ? body.defaultGroupId.trim()
            : (typeof row.default_group_id === "string" ? row.default_group_id : null);
      const now = new Date().toISOString();
      await db
        .prepare(
          `UPDATE paytrol_profiles
           SET display_name = ?, default_fuel_type = ?, currency = ?, last_fuel_price = ?, default_group_id = ?, updated_at = ?
           WHERE user_id = ?`,
        )
        .bind(displayName, defaultFuelType, currency, lastFuelPrice, defaultGroupId, now, actor.userId)
        .run();
      const updated = await db
        .prepare("SELECT * FROM paytrol_profiles WHERE user_id = ?")
        .bind(actor.userId)
        .first<Record<string, unknown>>();
      return successResponse(
        { profile: toProfileDto(updated ?? row, env, getCachedSplitecoOrgSlug(actor.userId)) },
        requestId,
        200,
      );
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  // ── SplitEco Groups & Members (Paytrol-tracked only by default) ──
  const ensureTrackedGroupsTable = async () => {
    if (trackedGroupsTableEnsured) return;
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS paytrol_tracked_groups (
          user_id TEXT NOT NULL,
          spliteco_group_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, spliteco_group_id)
        )`,
      )
      .run();
    trackedGroupsTableEnsured = true;
  };

  const getTrackedGroupIds = async (): Promise<Set<string>> => {
    await ensureTrackedGroupsTable();
    const res = await db
      .prepare("SELECT spliteco_group_id FROM paytrol_tracked_groups WHERE user_id = ?")
      .bind(actor.userId)
      .all<{ spliteco_group_id: string }>();
    return new Set((res.results ?? []).map((r) => String(r.spliteco_group_id)));
  };

  const trackGroupId = async (gid: string) => {
    await ensureTrackedGroupsTable();
    await db
      .prepare(
        "INSERT OR IGNORE INTO paytrol_tracked_groups (user_id, spliteco_group_id, created_at) VALUES (?, ?, ?)",
      )
      .bind(actor.userId, gid, new Date().toISOString())
      .run();
  };

  const untrackGroupId = async (gid: string) => {
    await ensureTrackedGroupsTable();
    await db
      .prepare("DELETE FROM paytrol_tracked_groups WHERE user_id = ? AND spliteco_group_id = ?")
      .bind(actor.userId, gid)
      .run();
  };

  if (pathname === "/v1/paytrol/groups") {
    if (request.method === "GET") {
      const scope = new URL(request.url).searchParams.get("scope");
      const [res, trackedIds] = await Promise.all([spliteco.listGroups(), getTrackedGroupIds()]);
      if (!res.ok) return mapSplitecoError(res.error, requestId);
      const allMapped = res.value.map(mapGroup);
      if (scope === "all") {
        return successResponse(
          { groups: allMapped, trackedIds: [...trackedIds] },
          requestId,
          200,
        );
      }
      return successResponse(
        { groups: allMapped.filter((g) => trackedIds.has(g.id)) },
        requestId,
        200,
      );
    }
    if (request.method === "POST") {
      let body: { name?: unknown };
      try {
        body = (await request.json()) as { name?: unknown };
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
      if (!name) return errorResponse("validation_failed", "Group name is required", 400, requestId);
      const res = await spliteco.createGroup(name);
      if (!res.ok) return mapSplitecoError(res.error, requestId);
      await trackGroupId(res.value.id);
      return successResponse({ group: mapGroup(res.value) }, requestId, 201);
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const groupTrackMatch = /^\/v1\/paytrol\/groups\/([^/]+)\/track$/.exec(pathname);
  if (groupTrackMatch) {
    const groupId = decodeURIComponent(groupTrackMatch[1]!);
    if (request.method === "POST") {
      const res = await spliteco.getGroup(groupId);
      if (!res.ok) return mapSplitecoError(res.error, requestId);
      await trackGroupId(groupId);
      return successResponse({ group: mapGroup(res.value), tracked: true }, requestId, 200);
    }
    if (request.method === "DELETE") {
      await untrackGroupId(groupId);
      return successResponse({ groupId, tracked: false }, requestId, 200);
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const groupIdMatch = /^\/v1\/paytrol\/groups\/([^/]+)$/.exec(pathname);
  if (groupIdMatch) {
    const groupId = decodeURIComponent(groupIdMatch[1]!);
    if (request.method === "GET") {
      const res = await spliteco.getGroup(groupId);
      if (!res.ok) return mapSplitecoError(res.error, requestId);
      return successResponse({ group: mapGroup(res.value) }, requestId, 200);
    }
    if (request.method === "PATCH") {
      let body: { name?: unknown };
      try {
        body = (await request.json()) as { name?: unknown };
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
      if (!name) return errorResponse("validation_failed", "Group name is required", 400, requestId);
      const res = await spliteco.renameGroup(groupId, name);
      if (!res.ok) return mapSplitecoError(res.error, requestId);
      const renamed = res.value;
      await afterWrite("group realtime", () =>
        publishToSubs(env, db, renamed.members.map((m) => m.userId), actor.userId, { type: "group.changed", groupId, id: groupId }),
      );
      return successResponse({ group: mapGroup(renamed) }, requestId, 200);
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const groupMembersMatch = /^\/v1\/paytrol\/groups\/([^/]+)\/members$/.exec(pathname);
  if (groupMembersMatch) {
    if (request.method !== "POST") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const groupId = decodeURIComponent(groupMembersMatch[1]!);
    let body: { displayName?: unknown; email?: unknown; userId?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
    }
    const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 80) : "";
    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : undefined;
    const userId = typeof body.userId === "string" && body.userId.trim() ? body.userId.trim() : undefined;
    if (!displayName && !email && !userId) {
      return errorResponse("validation_failed", "Enter a name or email to add someone", 400, requestId);
    }
    const res = await spliteco.addMember(groupId, {
      displayName: displayName || (email ? email.split("@")[0]! : "Rider"),
      ...(email ? { email } : {}),
      ...(userId ? { userId } : {}),
    });
    if (!res.ok) return mapSplitecoError(res.error, requestId);
    const updatedGroup = res.value;
    await afterWrite("member added notify", async () => {
      const added = updatedGroup.members.filter(
        (m) => !m.userId.startsWith("frn_") && ((userId && m.userId === userId) || (email && m.email?.toLowerCase() === email)),
      );
      await Promise.all([
        notifyMemberAdded(env, db, { id: updatedGroup.id, name: updatedGroup.name }, added.map((m) => m.userId), notifyActor),
        publishToSubs(env, db, updatedGroup.members.map((m) => m.userId), actor.userId, {
          type: "group.changed",
          groupId: updatedGroup.id,
          id: updatedGroup.id,
        }),
      ]);
    });
    return successResponse({ group: mapGroup(updatedGroup) }, requestId, 200);
  }

  const removeMemberMatch = /^\/v1\/paytrol\/groups\/([^/]+)\/members\/([^/]+)$/.exec(pathname);
  if (removeMemberMatch) {
    if (request.method !== "DELETE") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const groupId = decodeURIComponent(removeMemberMatch[1]!);
    const memberSub = decodeURIComponent(removeMemberMatch[2]!);
    const res = await spliteco.removeMember(groupId, memberSub);
    if (!res.ok) return mapSplitecoError(res.error, requestId);
    const afterRemove = res.value;
    await afterWrite("group realtime", () =>
      publishToSubs(env, db, [...afterRemove.members.map((m) => m.userId), memberSub], actor.userId, {
        type: "group.changed",
        groupId,
        id: groupId,
      }),
    );
    return successResponse({ group: mapGroup(afterRemove) }, requestId, 200);
  }

  // ── Vehicles (multi-vehicle including Electric / EV) ─────────
  const ensureVehiclesTable = async () => {
    if (vehiclesTableEnsured) return;
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS paytrol_vehicles (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          fuel_type TEXT NOT NULL,
          default_mileage REAL NOT NULL DEFAULT 0,
          default_price REAL NOT NULL DEFAULT 0,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      )
      .run();
    vehiclesTableEnsured = true;
  };

  const ensureSettlementsTable = async () => {
    if (settlementsTableEnsured) return;
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS paytrol_settlements (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          spliteco_group_id TEXT NOT NULL DEFAULT '',
          spliteco_settlement_id TEXT,
          from_user_id TEXT NOT NULL,
          to_user_id TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          amount_cents INTEGER NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'upi',
          note TEXT,
          settled_at TEXT NOT NULL
        )`,
      )
      .run();
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS paytrol_settlements_once
         ON paytrol_settlements (user_id, spliteco_settlement_id) WHERE spliteco_settlement_id IS NOT NULL`,
      )
      .run();
    settlementsTableEnsured = true;
  };

  if (pathname === "/v1/paytrol/vehicles") {
    await ensureVehiclesTable();
    if (request.method === "GET") {
      const res = await db
        .prepare("SELECT * FROM paytrol_vehicles WHERE user_id = ? ORDER BY is_default DESC, created_at ASC")
        .bind(actor.userId)
        .all<Record<string, unknown>>();
      return successResponse({ vehicles: (res.results ?? []).map(rowToVehicle) }, requestId, 200);
    }
    if (request.method === "POST") {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
      if (!name) return errorResponse("validation_failed", "Vehicle name is required.", 400, requestId);
      const fuelType = parseFuelType(body.fuelType) ?? "petrol";
      const defaultMileage =
        body.defaultMileage !== undefined && Number.isFinite(Number(body.defaultMileage)) && Number(body.defaultMileage) >= 0
          ? Number(body.defaultMileage)
          : 0;
      const defaultPrice =
        body.defaultPrice !== undefined && Number.isFinite(Number(body.defaultPrice)) && Number(body.defaultPrice) >= 0
          ? Number(body.defaultPrice)
          : 0;

      const existingCount = await db
        .prepare("SELECT COUNT(*) AS cnt FROM paytrol_vehicles WHERE user_id = ?")
        .bind(actor.userId)
        .first<{ cnt: number }>();
      const makeDefault = body.isDefault === true || Number(existingCount?.cnt ?? 0) === 0;
      if (makeDefault) {
        await db.prepare("UPDATE paytrol_vehicles SET is_default = 0 WHERE user_id = ?").bind(actor.userId).run();
      }
      const id = randomId("veh");
      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO paytrol_vehicles
           (id, user_id, name, fuel_type, default_mileage, default_price, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, actor.userId, name, fuelType, defaultMileage, defaultPrice, makeDefault ? 1 : 0, now, now)
        .run();
      const created = await db
        .prepare("SELECT * FROM paytrol_vehicles WHERE id = ?")
        .bind(id)
        .first<Record<string, unknown>>();
      return successResponse({ vehicle: rowToVehicle(created!) }, requestId, 201);
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const vehicleIdMatch = /^\/v1\/paytrol\/vehicles\/([^/]+)$/.exec(pathname);
  if (vehicleIdMatch) {
    await ensureVehiclesTable();
    const vehicleId = decodeURIComponent(vehicleIdMatch[1]!);
    const existing = await db
      .prepare("SELECT * FROM paytrol_vehicles WHERE id = ? AND user_id = ?")
      .bind(vehicleId, actor.userId)
      .first<Record<string, unknown>>();
    if (!existing) return errorResponse("not_found", "Vehicle not found.", 404, requestId);

    if (request.method === "DELETE") {
      await db.prepare("DELETE FROM paytrol_vehicles WHERE id = ? AND user_id = ?").bind(vehicleId, actor.userId).run();
      if (Number(existing.is_default ?? 0) === 1) {
        const next = await db
          .prepare("SELECT id FROM paytrol_vehicles WHERE user_id = ? ORDER BY created_at ASC LIMIT 1")
          .bind(actor.userId)
          .first<{ id: string }>();
        if (next) {
          await db.prepare("UPDATE paytrol_vehicles SET is_default = 1 WHERE id = ?").bind(next.id).run();
        }
      }
      return successResponse({ id: vehicleId }, requestId, 200);
    }
    if (request.method === "PATCH") {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }
      const name =
        typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : String(existing.name);
      const fuelType = parseFuelType(body.fuelType) ?? (parseFuelType(existing.fuel_type) ?? "petrol");
      const defaultMileage =
        body.defaultMileage !== undefined && Number.isFinite(Number(body.defaultMileage)) && Number(body.defaultMileage) >= 0
          ? Number(body.defaultMileage)
          : Number(existing.default_mileage ?? 0);
      const defaultPrice =
        body.defaultPrice !== undefined && Number.isFinite(Number(body.defaultPrice)) && Number(body.defaultPrice) >= 0
          ? Number(body.defaultPrice)
          : Number(existing.default_price ?? 0);
      const makeDefault = body.isDefault === true ? 1 : Number(existing.is_default ?? 0);
      if (body.isDefault === true) {
        await db.prepare("UPDATE paytrol_vehicles SET is_default = 0 WHERE user_id = ?").bind(actor.userId).run();
      }
      const now = new Date().toISOString();
      await db
        .prepare(
          `UPDATE paytrol_vehicles
           SET name = ?, fuel_type = ?, default_mileage = ?, default_price = ?, is_default = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        )
        .bind(name, fuelType, defaultMileage, defaultPrice, makeDefault, now, vehicleId, actor.userId)
        .run();
      const updated = await db
        .prepare("SELECT * FROM paytrol_vehicles WHERE id = ?")
        .bind(vehicleId)
        .first<Record<string, unknown>>();
      return successResponse({ vehicle: rowToVehicle(updated!) }, requestId, 200);
    }
    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  // ── Direct Settle-Up from Paytrol (synced to SplitEco) ───────
  if (pathname === "/v1/paytrol/settlements") {
    if (request.method !== "POST") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    await ensureSettlementsTable();
    let body: {
      groupId?: unknown;
      fromUserId?: unknown;
      toUserId?: unknown;
      amountCents?: unknown;
      currency?: unknown;
      paymentMethod?: unknown;
      note?: unknown;
      idempotencyKey?: unknown;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
    }
    const fromUserId = typeof body.fromUserId === "string" ? body.fromUserId.trim() : "";
    const toUserId = typeof body.toUserId === "string" ? body.toUserId.trim() : "";
    const amountCents = Math.round(Number(body.amountCents ?? 0));
    if (!fromUserId || !toUserId || fromUserId === toUserId) {
      return errorResponse("validation_failed", "Valid payer and recipient are required.", 400, requestId);
    }
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      return errorResponse("validation_failed", "Settlement amount must be greater than zero.", 400, requestId);
    }
    const rawGroupId = typeof body.groupId === "string" ? body.groupId.trim() : "";
    const groupId = rawGroupId && rawGroupId !== "__direct__" ? rawGroupId : null;
    const currency =
      typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
        ? body.currency.trim().toUpperCase()
        : "INR";
    const paymentMethod: SettlementMethod =
      body.paymentMethod === "cash"
        ? "cash"
        : body.paymentMethod === "bank_transfer"
          ? "bank_transfer"
          : "upi";
    const note =
      typeof body.note === "string" && body.note.trim()
        ? body.note.trim().slice(0, 140)
        : "Settled via Paytrol";

    // A client key (one per settle-up attempt, reused on retry) makes SplitEco
    // answer a retry with the same payment instead of recording it twice.
    const clientKey =
      typeof body.idempotencyKey === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.idempotencyKey.trim())
        ? body.idempotencyKey.trim()
        : null;
    if (body.idempotencyKey !== undefined && body.idempotencyKey !== null && !clientKey) {
      return errorResponse("validation_failed", "idempotencyKey must be 8–64 letters, digits, - or _.", 400, requestId);
    }

    const id = randomId("pst");
    const stlRes = await spliteco.createSettlement(
      { groupId, fromUserId, toUserId, currency, amountCents, paymentMethod, note },
      clientKey ? `paytrol-stl-${actor.userId}-${clientKey}` : `paytrol-stl-${id}`,
    );
    if (!stlRes.ok) {
      if (stlRes.error.kind === "scope") {
        return errorResponse("spliteco_scope", "SplitEco hasn't allowed Paytrol to record payments yet.", 403, requestId);
      }
      return mapSplitecoError(stlRes.error, requestId);
    }

    // A retry of a payment already stored (same SplitEco payment id): answer
    // with the stored row and don't notify again. The unique index makes this
    // hold even when two retries race.
    const storedReplay = async (): Promise<Response | null> => {
      const prior = await db
        .prepare("SELECT * FROM paytrol_settlements WHERE user_id = ? AND spliteco_settlement_id = ? LIMIT 1")
        .bind(actor.userId, stlRes.value.id)
        .first<Record<string, unknown>>();
      if (!prior) return null;
      const replay: PaytrolSettlement = {
        id: String(prior.id),
        groupId: typeof prior.spliteco_group_id === "string" && prior.spliteco_group_id ? prior.spliteco_group_id : null,
        fromUserId: String(prior.from_user_id),
        toUserId: String(prior.to_user_id),
        currency: String(prior.currency),
        amountCents: Number(prior.amount_cents),
        paymentMethod: (prior.payment_method === "cash" || prior.payment_method === "bank_transfer"
          ? prior.payment_method
          : "upi") as SettlementMethod,
        note: typeof prior.note === "string" ? prior.note : null,
        settledAt: String(prior.settled_at),
      };
      return successResponse({ settlement: replay }, requestId, 200);
    };
    if (clientKey) {
      const replayed = await storedReplay();
      if (replayed) return replayed;
    }

    const settledAt = stlRes.value.settledAt || new Date().toISOString();
    const inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO paytrol_settlements
         (id, user_id, spliteco_group_id, spliteco_settlement_id, from_user_id, to_user_id, currency, amount_cents, payment_method, note, settled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        actor.userId,
        groupId ?? "",
        stlRes.value.id,
        fromUserId,
        toUserId,
        currency,
        amountCents,
        paymentMethod,
        note,
        settledAt,
      )
      .run();
    if (Number(inserted.meta?.changes ?? 1) === 0) {
      const replayed = await storedReplay();
      if (replayed) return replayed;
    }

    const settlement: PaytrolSettlement = {
      id,
      groupId,
      fromUserId,
      toUserId,
      currency,
      amountCents,
      paymentMethod,
      note,
      settledAt,
    };
    await afterWrite("payment notify", async () => {
      const actorSub = await spliteco.resolveSub();
      const payment = { id: stlRes.value.id, groupId, fromUserId, toUserId, currency, amountCents };
      await Promise.all([
        notifyPayment(env, db, payment, notifyActor, actorSub),
        publishToSubs(env, db, [fromUserId, toUserId], actor.userId, { type: "payment.added", groupId, id }),
      ]);
    });
    return successResponse({ settlement }, requestId, 201);
  }

  // ── Balances (computed strictly from Paytrol fuel trips + Paytrol settlements) ─────
  if (pathname === "/v1/paytrol/balances") {
    if (request.method !== "GET") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    await ensureSettlementsTable();
    const [profileRow, tripsResult, settlementsResult, handlesRes, groupsRes] = await Promise.all([
      ensureProfile(db, actor, null),
      db
        .prepare("SELECT * FROM paytrol_trips WHERE creator_uid = ? ORDER BY created_at DESC LIMIT 500")
        .bind(actor.userId)
        .all<Record<string, unknown>>(),
      db
        .prepare("SELECT * FROM paytrol_settlements WHERE user_id = ? ORDER BY settled_at DESC LIMIT 500")
        .bind(actor.userId)
        .all<Record<string, unknown>>(),
      spliteco.listPaymentHandles().catch(() => ({ ok: false as const, error: { kind: "unavailable" as const, message: "" } })),
      spliteco.listGroups().catch(() => ({ ok: false as const, error: { kind: "unavailable" as const, message: "" } })),
    ]);

    const currentSub =
      (typeof profileRow.spliteco_sub === "string" && profileRow.spliteco_sub) ||
      (await spliteco.resolveSub()) ||
      actor.userId;
    const webBase = env.SPLITECO_WEB_URL?.replace(/\/+$/, "") ?? null;
    const orgSlug = getCachedSplitecoOrgSlug(actor.userId);
    const currency = String(profileRow.currency || "INR");

    const upiByUser = new Map<string, string>();
    if (handlesRes.ok) {
      for (const h of handlesRes.value) upiByUser.set(h.userId, h.upiId);
    }
    const avatarByUser = new Map<string, string>();
    if (groupsRes.ok) {
      for (const g of groupsRes.value) {
        for (const m of g.members) {
          if (m.avatarUrl && !avatarByUser.has(m.userId)) avatarByUser.set(m.userId, m.avatarUrl);
        }
      }
    }

    const grouped = new Map<
      string,
      {
        groupId: string;
        groupName: string;
        isDirect: boolean;
        trips: PaytrolBalanceTripInput[];
        settlements: PaytrolBalanceSettlementInput[];
      }
    >();

    for (const row of tripsResult.results ?? []) {
      const rawGid = typeof row.spliteco_group_id === "string" ? row.spliteco_group_id.trim() : "";
      const isDirect = !rawGid;
      const key = isDirect ? "__direct__" : rawGid;
      const groupName = isDirect
        ? "Direct fuel splits"
        : String(row.spliteco_group_name || "SplitEco Group");

      let participants: PaytrolTripParticipant[] = [];
      try {
        const parsed = JSON.parse(String(row.participants_json ?? "[]"));
        if (Array.isArray(parsed)) participants = parsed as PaytrolTripParticipant[];
      } catch {
        participants = [];
      }

      const bucket = grouped.get(key) ?? {
        groupId: key,
        groupName,
        isDirect,
        trips: [],
        settlements: [],
      };
      bucket.trips.push({
        creatorSub: String(row.creator_sub || currentSub || actor.userId),
        creatorName: String(row.creator_name || profileRow.display_name || actor.displayName || "You"),
        participants: participants.map((p) => ({
          sub: p.sub,
          displayName: p.displayName || p.email || "Rider",
          shareAmount: Number(p.shareAmount ?? 0),
        })),
      });
      grouped.set(key, bucket);
    }

    for (const srow of settlementsResult.results ?? []) {
      const rawGid = typeof srow.spliteco_group_id === "string" ? srow.spliteco_group_id.trim() : "";
      const key = rawGid || "__direct__";
      const bucket = grouped.get(key);
      if (bucket) {
        bucket.settlements.push({
          fromUserId: String(srow.from_user_id),
          toUserId: String(srow.to_user_id),
          amountCents: Number(srow.amount_cents ?? 0),
        });
      }
    }

    const summaries = [...grouped.values()].map((bucket) => {
      const computed = computePaytrolGroupBalances(bucket.trips, currency, bucket.settlements);
      return {
        groupId: bucket.groupId,
        groupName: bucket.groupName,
        splitecoUrl:
          !bucket.isDirect && webBase
            ? `${webBase}${orgSlug ? `/${orgSlug}` : ""}/groups/${encodeURIComponent(bucket.groupId)}`
            : null,
        members: computed.members,
        transfers: computed.transfers.map((t) => ({
          ...t,
          fromAvatarUrl: avatarByUser.get(t.fromUserId) ?? null,
          toAvatarUrl: avatarByUser.get(t.toUserId) ?? null,
          toUpiId: upiByUser.get(t.toUserId) ?? null,
        })),
      };
    });

    const payload: PaytrolBalancesResponse = {
      currentSub: currentSub ?? actor.userId,
      splitecoWebUrl: webBase,
      groups: summaries,
    };
    return successResponse(payload, requestId, 200);
  }

  // ── Dashboard Vision AI Extraction & 7-day Photo Storage ─────
  if (pathname === "/v1/paytrol/extract") {
    if (request.method !== "POST") return errorResponse("unsupported", "Method not allowed", 405, requestId);

    // Per-user 24h scan rate-limit in D1
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const usageRow = await db
      .prepare("SELECT * FROM paytrol_scan_usage WHERE user_id = ?")
      .bind(actor.userId)
      .first<{ window_start: string; found_count: number; attempt_count: number }>();

    let windowStart = nowIso;
    let foundCount = 0;
    let attemptCount = 0;
    if (usageRow && nowMs - new Date(usageRow.window_start).getTime() < DAY_MS) {
      windowStart = usageRow.window_start;
      foundCount = Number(usageRow.found_count ?? 0);
      attemptCount = Number(usageRow.attempt_count ?? 0);
    }
    if (foundCount >= DAILY_SCAN_LIMIT || attemptCount >= DAILY_ATTEMPT_LIMIT) {
      return errorResponse(
        "rate_limited",
        "Daily scan limit reached. Please enter the trip details manually.",
        429,
        requestId,
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return errorResponse("bad_request", "Expected multipart/form-data with a photo field", 400, requestId);
    }
    const rawFile = formData.get("photo") as unknown;
    if (
      !rawFile ||
      typeof rawFile !== "object" ||
      typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function"
    ) {
      return errorResponse("validation_failed", "No photo provided. Please capture or select a photo.", 400, requestId);
    }
    const file = rawFile as { type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
    if (!file.type.startsWith("image/")) {
      return errorResponse("validation_failed", "Please select a valid image file.", 400, requestId);
    }
    if (file.size > 10 * 1024 * 1024) {
      return errorResponse("validation_failed", "Photo is too large. Please select an image under 10 MB.", 400, requestId);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const base64 = bytesToBase64(bytes);
    const mimeType = file.type || "image/jpeg";

    // Always store the photo (7-day retention) so even manual fallback keeps photo proof
    const photoId = randomId("pht");
    const expiresAt = new Date(nowMs + PHOTO_RETENTION_MS).toISOString();
    await db
      .prepare("INSERT INTO paytrol_photos (id, user_id, mime_type, data_base64, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(photoId, actor.userId, mimeType, base64, expiresAt, nowIso)
      .run();
    const photoUrl = `${publicApiBase}/v1/paytrol/photos/${encodeURIComponent(photoId)}`;

    attemptCount += 1;
    const scanRes = await spliteco.scanOdometer(base64, mimeType);
    if (!scanRes.ok) {
      if (scanRes.error.kind === "disconnected") return mapSplitecoError(scanRes.error, requestId);
      if (scanRes.error.kind === "rate_limited") return mapSplitecoError(scanRes.error, requestId);
      return successResponse(
        {
          extraction: {
            photoId,
            photoUrl,
            distanceKm: 0,
            avgMileageKmpl: 0,
            confidenceDistance: "low" as const,
            confidenceMileage: "low" as const,
            rawText: "",
            manualFallback: true,
            message: scanRes.error.message || "Could not scan dashboard via SplitEco. Enter the distance and mileage manually.",
          },
        },
        requestId,
        200,
      );
    }

    const extracted = scanRes.value;
    if (!extracted || (extracted.distanceKm <= 0 && extracted.avgMileageKmpl <= 0)) {
      return successResponse(
        {
          extraction: {
            photoId,
            photoUrl,
            distanceKm: extracted?.distanceKm ?? 0,
            avgMileageKmpl: extracted?.avgMileageKmpl ?? 0,
            confidenceDistance: "low" as const,
            confidenceMileage: "low" as const,
            rawText: extracted?.rawText ?? "",
            manualFallback: true,
            message: "No trip meter or average economy was readable in that photo. Enter the readings manually.",
          },
        },
        requestId,
        200,
      );
    }

    foundCount += 1;
    await db
      .prepare(
        `INSERT INTO paytrol_scan_usage (user_id, window_start, found_count, attempt_count)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET window_start = excluded.window_start, found_count = excluded.found_count, attempt_count = excluded.attempt_count`,
      )
      .bind(actor.userId, windowStart, foundCount, attemptCount)
      .run();

    return successResponse(
      {
        extraction: {
          photoId,
          photoUrl,
          distanceKm: extracted.distanceKm,
          avgMileageKmpl: extracted.avgMileageKmpl,
          odometerKm: extracted.odometerKm,
          detectedTrips: extracted.detectedTrips,
          confidenceDistance: extracted.confidenceDistance,
          confidenceMileage: extracted.confidenceMileage,
          rawText: extracted.rawText,
          manualFallback: false,
        },
      },
      requestId,
      200,
    );
  }

  const photoMatch = /^\/v1\/paytrol\/photos\/([^/]+)$/.exec(pathname);
  if (photoMatch) {
    if (request.method !== "GET") return errorResponse("unsupported", "Method not allowed", 405, requestId);
    const photoId = decodeURIComponent(photoMatch[1]!);
    const row = await db
      .prepare("SELECT mime_type, data_base64, expires_at FROM paytrol_photos WHERE id = ?")
      .bind(photoId)
      .first<{ mime_type: string; data_base64: string; expires_at: string }>();
    if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
      return errorResponse("not_found", "Photo not found or expired", 404, requestId);
    }
    return new Response(base64ToBytes(row.data_base64), {
      status: 200,
      headers: {
        "content-type": row.mime_type || "image/jpeg",
        "cache-control": "private, max-age=3600",
        "x-request-id": requestId,
      },
    });
  }

  // ── Trips (stored in D1, finalized fuel split synced to SplitEco) ─
  if (pathname === "/v1/paytrol/trips") {
    if (request.method === "GET") {
      const cutoff = new Date(Date.now() - PHOTO_RETENTION_MS).toISOString();
      await db
        .prepare("UPDATE paytrol_trips SET photo_id = NULL WHERE creator_uid = ? AND photo_id IS NOT NULL AND created_at < ?")
        .bind(actor.userId, cutoff)
        .run();
      const rows = await db
        .prepare("SELECT * FROM paytrol_trips WHERE creator_uid = ? ORDER BY created_at DESC LIMIT 200")
        .bind(actor.userId)
        .all<Record<string, unknown>>();
      const trips = (rows.results ?? []).map((r) => rowToTrip(r, publicApiBase));
      return successResponse({ trips }, requestId, 200);
    }

    if (request.method === "POST") {
      let body: {
        splitecoGroupId?: unknown;
        photoId?: unknown;
        distanceKm?: unknown;
        avgMileageKmpl?: unknown;
        fuelPricePerLiter?: unknown;
        splitMode?: unknown;
        participants?: unknown;
        name?: unknown;
        tripDate?: unknown;
      };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }

      const distanceKm = Number(body.distanceKm);
      const avgMileageKmpl = Number(body.avgMileageKmpl);
      const fuelPricePerLiter = Number(body.fuelPricePerLiter);
      if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
        return errorResponse("validation_failed", "Distance must be greater than zero.", 400, requestId);
      }
      if (!Number.isFinite(avgMileageKmpl) || avgMileageKmpl <= 0) {
        return errorResponse("validation_failed", "Average mileage must be greater than zero.", 400, requestId);
      }
      if (!Number.isFinite(fuelPricePerLiter) || fuelPricePerLiter <= 0) {
        return errorResponse("validation_failed", "Fuel price must be greater than zero.", 400, requestId);
      }

      const groupId =
        typeof body.splitecoGroupId === "string" && body.splitecoGroupId.trim()
          ? body.splitecoGroupId.trim()
          : null;

      const creatorSub = await spliteco.resolveSub();
      if (!creatorSub) {
        return errorResponse("spliteco_not_linked", "Sign in with SplitEco to split trips.", 412, requestId);
      }

      let groupName = "Direct split";
      const memberMap = new Map<string, { userId: string; displayName: string; email: string | null }>();
      if (groupId) {
        const groupRes = await spliteco.getGroup(groupId);
        if (!groupRes.ok) return mapSplitecoError(groupRes.error, requestId);
        groupName = groupRes.value.name;
        for (const m of groupRes.value.members) {
          memberMap.set(m.userId, m);
        }
      } else {
        const groupsRes = await spliteco.listGroups();
        if (groupsRes.ok) {
          for (const g of groupsRes.value) {
            for (const m of g.members) {
              if (!memberMap.has(m.userId)) memberMap.set(m.userId, m);
            }
          }
        }
      }

      const rawParticipants = Array.isArray(body.participants) ? body.participants : [];
      const participants: PaytrolTripParticipant[] = [];
      const seen = new Set<string>();
      for (const item of rawParticipants) {
        if (!item || typeof item !== "object") continue;
        const p = item as {
          sub?: unknown;
          displayName?: unknown;
          customPercentage?: unknown;
          customKm?: unknown;
        };
        const sub = typeof p.sub === "string" ? p.sub.trim() : "";
        if (!sub || seen.has(sub)) continue;
        const member = memberMap.get(sub);
        if (groupId && !member) {
          return errorResponse("validation_failed", "Every rider must belong to the selected SplitEco group.", 400, requestId);
        }
        seen.add(sub);
        const fallbackName =
          typeof p.displayName === "string" && p.displayName.trim()
            ? p.displayName.trim()
            : sub === creatorSub
              ? actor.displayName || "You"
              : "Rider";
        participants.push({
          sub,
          displayName: member?.displayName || member?.email || fallbackName,
          email: member?.email ?? null,
          shareAmount: 0,
          customPercentage:
            p.customPercentage === null || p.customPercentage === undefined ? null : Number(p.customPercentage),
          customKm: p.customKm === null || p.customKm === undefined ? null : Number(p.customKm),
        });
      }
      if (participants.length === 0) {
        return errorResponse("validation_failed", "Select at least one rider for this trip.", 400, requestId);
      }

      const splitMode: SplitMode =
        body.splitMode === "custom" ? "custom" : body.splitMode === "distance" ? "distance" : "equal";
      const { fuelUsedLiters, totalCost } = computeTripCost(distanceKm, avgMileageKmpl, fuelPricePerLiter);
      const shares =
        splitMode === "custom"
          ? splitByPercentages(totalCost, participants.map((p) => Number(p.customPercentage)))
          : splitMode === "distance"
            ? splitByDistances(totalCost, participants.map((p) => Number(p.customKm)))
            : splitEqually(totalCost, participants.length);
      if (!shares) {
        return errorResponse(
          "validation_failed",
          splitMode === "distance"
            ? "Enter a valid non-negative km for each rider (at least one > 0)."
            : "Custom split percentages must total 100.",
          400,
          requestId,
        );
      }
      participants.forEach((p, idx) => {
        p.shareAmount = shares[idx] ?? 0;
        if (splitMode !== "custom") p.customPercentage = null;
        if (splitMode !== "distance") p.customKm = null;
      });

      const name = cleanTripName(body.name);
      const tripDate = body.tripDate ? cleanTripDate(body.tripDate) : null;
      if (body.tripDate && !tripDate) {
        return errorResponse("validation_failed", "Invalid trip date (expected YYYY-MM-DD).", 400, requestId);
      }
      const photoId = typeof body.photoId === "string" && body.photoId.trim() ? body.photoId.trim() : null;
      const tripId = randomId("trp");

      const profileRow = await ensureProfile(db, actor, creatorSub);
      const currency = String(profileRow.currency || "INR");

      const expenseBody = buildFuelExpenseBody({
        tripId,
        groupId,
        name,
        tripDate,
        currency,
        distanceKm,
        avgMileageKmpl,
        fuelPricePerLiter,
        fuelUsedLiters,
        totalCost,
        creatorSub,
        participants,
      });

      const expRes = await spliteco.createExpense(expenseBody, `paytrol-trip-${tripId}`);
      if (!expRes.ok) return mapSplitecoError(expRes.error, requestId);

      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO paytrol_trips
           (id, creator_uid, creator_sub, creator_name, spliteco_group_id, spliteco_group_name,
            spliteco_expense_id, spliteco_updated_at, changed_in_spliteco, name, trip_date, photo_id,
            distance_km, avg_mileage_kmpl, fuel_price_per_l, fuel_used_liters, total_cost,
            split_mode, participants_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          tripId,
          actor.userId,
          creatorSub,
          String(profileRow.display_name || actor.displayName),
          groupId ?? "",
          groupName,
          expRes.value.id,
          expRes.value.updatedAt || now,
          name,
          tripDate,
          photoId,
          distanceKm,
          avgMileageKmpl,
          fuelPricePerLiter,
          fuelUsedLiters,
          totalCost,
          splitMode,
          JSON.stringify(participants),
          now,
          now,
        )
        .run();

      // Remember fuel price (and last-used group + track it when one was chosen) on profile
      if (groupId) {
        await Promise.all([
          db
            .prepare("UPDATE paytrol_profiles SET last_fuel_price = ?, default_group_id = ?, updated_at = ? WHERE user_id = ?")
            .bind(fuelPricePerLiter, groupId, now, actor.userId)
            .run(),
          trackGroupId(groupId),
        ]);
      } else {
        await db
          .prepare("UPDATE paytrol_profiles SET last_fuel_price = ?, updated_at = ? WHERE user_id = ?")
          .bind(fuelPricePerLiter, now, actor.userId)
          .run();
      }

      const saved = await db.prepare("SELECT * FROM paytrol_trips WHERE id = ?").bind(tripId).first<Record<string, unknown>>();
      const tripLike: TripLike = {
        id: tripId,
        name,
        distanceKm,
        totalCost,
        currency,
        groupId,
        groupName: groupId ? groupName : null,
        participants,
      };
      // Only tell people the creator actually shares a group with: a direct
      // trip can name any rider, and a stranger must not get pushes from it.
      const known = participants.filter((p) => memberMap.has(p.sub));
      await afterWrite("trip added notify", () =>
        Promise.all([
          notifyTrip(env, db, "trip_added", { ...tripLike, participants: known }, notifyActor),
          publishToSubs(env, db, known.map((p) => p.sub), actor.userId, { type: "trip.added", groupId, id: tripId }),
        ]),
      );
      return successResponse({ trip: rowToTrip(saved!, publicApiBase) }, requestId, 201);
    }

    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  const tripIdMatch = /^\/v1\/paytrol\/trips\/([^/]+)$/.exec(pathname);
  if (tripIdMatch) {
    const tripId = decodeURIComponent(tripIdMatch[1]!);
    const existing = await db.prepare("SELECT * FROM paytrol_trips WHERE id = ?").bind(tripId).first<Record<string, unknown>>();
    if (!existing) return errorResponse("not_found", "Trip not found.", 404, requestId);
    if (String(existing.creator_uid) !== actor.userId) {
      return errorResponse("forbidden", "Only the trip creator can modify this trip.", 403, requestId);
    }

    if (request.method === "DELETE") {
      const expenseId = typeof existing.spliteco_expense_id === "string" ? existing.spliteco_expense_id : null;
      if (expenseId) {
        const delRes = await spliteco.deleteExpense(expenseId, `paytrol-trip-del-${tripId}`);
        if (!delRes.ok && delRes.error.kind !== "not_found") {
          return mapSplitecoError(delRes.error, requestId);
        }
      }
      if (typeof existing.photo_id === "string" && existing.photo_id) {
        await db.prepare("DELETE FROM paytrol_photos WHERE id = ?").bind(existing.photo_id).run();
      }
      await db.prepare("DELETE FROM paytrol_trips WHERE id = ?").bind(tripId).run();
      const deletedTrip = tripLikeFromRow(existing);
      await afterWrite("trip deleted notify", () =>
        Promise.all([
          notifyTrip(env, db, "trip_deleted", deletedTrip, notifyActor),
          publishToSubs(env, db, deletedTrip.participants.map((p) => p.sub), actor.userId, {
            type: "trip.deleted",
            groupId: deletedTrip.groupId,
            id: tripId,
          }),
        ]),
      );
      return successResponse({ id: tripId }, requestId, 200);
    }

    if (request.method === "PATCH") {
      let body: {
        distanceKm?: unknown;
        avgMileageKmpl?: unknown;
        fuelPricePerLiter?: unknown;
        splitMode?: unknown;
        participants?: unknown;
        name?: unknown;
        tripDate?: unknown;
      };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return errorResponse("bad_request", "Invalid JSON body", 400, requestId);
      }

      const distanceKm = body.distanceKm !== undefined ? Number(body.distanceKm) : Number(existing.distance_km);
      const avgMileageKmpl = body.avgMileageKmpl !== undefined ? Number(body.avgMileageKmpl) : Number(existing.avg_mileage_kmpl);
      const fuelPricePerLiter = body.fuelPricePerLiter !== undefined ? Number(body.fuelPricePerLiter) : Number(existing.fuel_price_per_l);
      if (!Number.isFinite(distanceKm) || distanceKm <= 0 || !Number.isFinite(avgMileageKmpl) || avgMileageKmpl <= 0 || !Number.isFinite(fuelPricePerLiter) || fuelPricePerLiter <= 0) {
        return errorResponse("validation_failed", "Distance, mileage, and fuel price must be greater than zero.", 400, requestId);
      }

      const rawExistingGroupId = typeof existing.spliteco_group_id === "string" ? existing.spliteco_group_id.trim() : "";
      const groupId: string | null = rawExistingGroupId || null;
      const memberMap = new Map<string, { userId: string; displayName: string; email: string | null }>();
      if (groupId) {
        const groupRes = await spliteco.getGroup(groupId);
        if (!groupRes.ok) return mapSplitecoError(groupRes.error, requestId);
        for (const m of groupRes.value.members) memberMap.set(m.userId, m);
      } else {
        const groupsRes = await spliteco.listGroups();
        if (groupsRes.ok) {
          for (const g of groupsRes.value) {
            for (const m of g.members) {
              if (!memberMap.has(m.userId)) memberMap.set(m.userId, m);
            }
          }
        }
      }

      const rawParticipants = Array.isArray(body.participants)
        ? body.participants
        : (JSON.parse(String(existing.participants_json ?? "[]")) as unknown[]);
      const participants: PaytrolTripParticipant[] = [];
      const seen = new Set<string>();
      for (const item of rawParticipants) {
        if (!item || typeof item !== "object") continue;
        const p = item as {
          sub?: unknown;
          displayName?: unknown;
          customPercentage?: unknown;
          customKm?: unknown;
        };
        const sub = typeof p.sub === "string" ? p.sub : "";
        if (!sub || seen.has(sub)) continue;
        const member = memberMap.get(sub);
        if (groupId && !member) continue;
        seen.add(sub);
        const fallbackName =
          typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : "Rider";
        participants.push({
          sub,
          displayName: member?.displayName || member?.email || fallbackName,
          email: member?.email ?? null,
          shareAmount: 0,
          customPercentage:
            p.customPercentage === null || p.customPercentage === undefined ? null : Number(p.customPercentage),
          customKm: p.customKm === null || p.customKm === undefined ? null : Number(p.customKm),
        });
      }
      if (participants.length === 0) {
        return errorResponse("validation_failed", "Select at least one rider.", 400, requestId);
      }

      const existingMode: SplitMode =
        existing.split_mode === "custom"
          ? "custom"
          : existing.split_mode === "distance"
            ? "distance"
            : "equal";
      const splitMode: SplitMode =
        body.splitMode === "custom"
          ? "custom"
          : body.splitMode === "distance"
            ? "distance"
            : body.splitMode === "equal"
              ? "equal"
              : existingMode;

      const { fuelUsedLiters, totalCost } = computeTripCost(distanceKm, avgMileageKmpl, fuelPricePerLiter);
      const shares =
        splitMode === "custom"
          ? splitByPercentages(totalCost, participants.map((p) => Number(p.customPercentage)))
          : splitMode === "distance"
            ? splitByDistances(totalCost, participants.map((p) => Number(p.customKm)))
            : splitEqually(totalCost, participants.length);
      if (!shares) {
        return errorResponse(
          "validation_failed",
          splitMode === "distance"
            ? "Enter a valid non-negative km for each rider (at least one > 0)."
            : "Custom split percentages must total 100.",
          400,
          requestId,
        );
      }
      participants.forEach((p, i) => {
        p.shareAmount = shares[i] ?? 0;
        if (splitMode !== "custom") p.customPercentage = null;
        if (splitMode !== "distance") p.customKm = null;
      });

      const name = body.name !== undefined ? cleanTripName(body.name) : (typeof existing.name === "string" ? existing.name : null);
      const tripDate =
        body.tripDate !== undefined
          ? body.tripDate === "" || body.tripDate === null
            ? null
            : cleanTripDate(body.tripDate)
          : (typeof existing.trip_date === "string" ? existing.trip_date : null);
      if (body.tripDate && !tripDate) {
        return errorResponse("validation_failed", "Invalid trip date.", 400, requestId);
      }

      const now = new Date().toISOString();
      let changedInSpliteco = Number(existing.changed_in_spliteco ?? 0) === 1;
      let splitecoUpdatedAt = typeof existing.spliteco_updated_at === "string" ? existing.spliteco_updated_at : null;
      const expenseId = typeof existing.spliteco_expense_id === "string" ? existing.spliteco_expense_id : null;

      if (expenseId && !changedInSpliteco) {
        const currentExp = await spliteco.getExpense(expenseId);
        if (currentExp.ok && currentExp.value.updatedBy && currentExp.value.updatedAt !== splitecoUpdatedAt) {
          changedInSpliteco = true;
        } else {
          const profileRow = await ensureProfile(db, actor, String(existing.creator_sub));
          const fullBody = buildFuelExpenseBody({
            tripId,
            groupId,
            name,
            tripDate,
            currency: String(profileRow.currency || "INR"),
            distanceKm,
            avgMileageKmpl,
            fuelPricePerLiter,
            fuelUsedLiters,
            totalCost,
            creatorSub: String(existing.creator_sub),
            participants,
          });
          const { groupId: _g, status: _s, ...patchBody } = fullBody;
          const updRes = await spliteco.updateExpense(expenseId, patchBody, `paytrol-trip-upd-${tripId}-${Date.now()}`);
          if (!updRes.ok) return mapSplitecoError(updRes.error, requestId);
          splitecoUpdatedAt = updRes.value.updatedAt || now;
        }
      }

      await db
        .prepare(
          `UPDATE paytrol_trips
           SET name = ?, trip_date = ?, distance_km = ?, avg_mileage_kmpl = ?, fuel_price_per_l = ?,
               fuel_used_liters = ?, total_cost = ?, split_mode = ?, participants_json = ?,
               spliteco_updated_at = ?, changed_in_spliteco = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          name,
          tripDate,
          distanceKm,
          avgMileageKmpl,
          fuelPricePerLiter,
          fuelUsedLiters,
          totalCost,
          splitMode,
          JSON.stringify(participants),
          splitecoUpdatedAt,
          changedInSpliteco ? 1 : 0,
          now,
          tripId,
        )
        .run();

      const updated = await db.prepare("SELECT * FROM paytrol_trips WHERE id = ?").bind(tripId).first<Record<string, unknown>>();
      if (updated) {
        const before = tripLikeFromRow(existing);
        const after = tripLikeFromRow(updated);
        // As on create: only people the editor shares a group with hear about it.
        after.participants = after.participants.filter((p) => memberMap.has(p.sub));
        const removed = before.participants
          .map((p) => p.sub)
          .filter((s) => memberMap.has(s) && !after.participants.some((p) => p.sub === s));
        await afterWrite("trip updated notify", () =>
          Promise.all([
            notifyTrip(env, db, "trip_updated", after, notifyActor, removed),
            publishToSubs(env, db, [...after.participants.map((p) => p.sub), ...removed], actor.userId, {
              type: "trip.updated",
              groupId: after.groupId,
              id: tripId,
            }),
          ]),
        );
      }
      return successResponse({ trip: rowToTrip(updated!, publicApiBase) }, requestId, 200);
    }

    return errorResponse("unsupported", "Method not allowed", 405, requestId);
  }

  return errorResponse("not_found", `Unknown Paytrol route: ${pathname}`, 404, requestId);
}
