/**
 * Paytrol notifications (TSK-10), cloned from SplitEco's inbox + Web Push.
 *
 * A notification belongs to one recipient Paytrol user (identity user id).
 * Trip riders and group members are SplitEco subs; a sub only gets one when it
 * is linked to a Paytrol account (identity_spliteco_links, or a Paytrol
 * profile that recorded the sub). The actor never gets one, and each
 * recipient's per-type preferences are respected. Rows older than 90 days are
 * pruned opportunistically on write. Every stored notification is also pushed
 * (when VAPID_PRIVATE_KEY is set) and announced on the recipient's realtime
 * hub as `{ type: "notification.new" }`.
 */
import {
  PAYTROL_NOTIFICATION_TYPES,
  type PaytrolNotification,
  type PaytrolNotificationPreferences,
  type PaytrolNotificationType,
} from "@saas/contracts/paytrol";
import type { Env } from "../env.js";
import { errorResponse, successResponse, validationError } from "../http.js";
import { publishTo } from "../realtime/publish.js";
import type { RealtimeEvent } from "../realtime/hub.js";
import { parseVapidKey, sendPush, vapidPublicKey, type PushSubscriptionRow } from "./web-push.js";

export interface NotifyActor {
  userId: string;
  displayName: string;
}

/** The slice of the SplitEco session the reminder check needs. */
export interface NotifySpliteco {
  resolveSub(): Promise<string | null>;
  listGroups(): Promise<
    { ok: true; value: Array<{ id: string; name: string; members: Array<{ userId: string }> }> } | { ok: false; error: { kind: string; message: string } }
  >;
}

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const REMINDER_WINDOW_MS = 60 * 60 * 1000;
const MAX_LIMIT = 100;

// ── Tables (migration 220; also ensured lazily like the other paytrol tables) ──

let tablesEnsured = false;
export async function ensureNotificationTables(db: D1Database): Promise<void> {
  if (tablesEnsured) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS paytrol_notifications (
        id TEXT PRIMARY KEY, recipient_user_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL,
        body TEXT NOT NULL, url TEXT, group_id TEXT, group_name TEXT, trip_id TEXT, settlement_id TEXT,
        actor_user_id TEXT, actor_name TEXT, amount_cents INTEGER, currency TEXT, created_at TEXT NOT NULL, read_at TEXT
      )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_paytrol_notifications_recipient
         ON paytrol_notifications (recipient_user_id, created_at DESC, id DESC)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS paytrol_notification_preferences (
        user_id TEXT PRIMARY KEY, disabled_types TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL
      )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS paytrol_push_subscriptions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL,
        auth TEXT NOT NULL, user_agent TEXT, created_at TEXT NOT NULL
      )`,
    ),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_paytrol_push_endpoint ON paytrol_push_subscriptions (endpoint)`),
  ]);
  tablesEnsured = true;
}

// ── Push ────────────────────────────────────────────────────────────────────

let pushKey: ReturnType<typeof parseVapidKey> = null;
let pushSubject = "mailto:support@paytrol.app";
/** Called per request with the worker's env; no key means no push, inbox only. */
export function configurePush(env: Env): void {
  pushKey = parseVapidKey(env.VAPID_PRIVATE_KEY);
  if (env.PUSH_SUBJECT) pushSubject = env.PUSH_SUBJECT;
}

async function pushTo(db: D1Database, items: StoredNotification[]): Promise<void> {
  if (!pushKey || items.length === 0) return;
  const users = [...new Set(items.map((n) => n.recipientUserId))];
  const res = await db
    .prepare(
      `SELECT id, user_id, endpoint, p256dh, auth FROM paytrol_push_subscriptions WHERE user_id IN (${users.map(() => "?").join(",")})`,
    )
    .bind(...users)
    .all<PushSubscriptionRow & { user_id: string }>();
  const subs = res.results ?? [];
  if (subs.length === 0) return;
  const gone = (
    await Promise.all(
      items.map((n) =>
        sendPush(pushKey!, pushSubject, subs.filter((s) => s.user_id === n.recipientUserId), {
          title: n.title,
          body: n.body,
          url: n.url,
          tag: n.tripId ?? n.settlementId ?? n.groupId ?? n.type,
        }),
      ),
    )
  ).flat();
  if (gone.length) {
    await db.prepare(`DELETE FROM paytrol_push_subscriptions WHERE id IN (${gone.map(() => "?").join(",")})`).bind(...gone).run();
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

let seq = 0;
/** Time-ordered ids, so `id DESC` breaks ties between rows made in the same millisecond. */
function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  seq = (seq + 1) % 1296;
  return `ntf_${Date.now().toString(36).padStart(9, "0")}${seq.toString(36).padStart(2, "0")}${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥", AUD: "A$", CAD: "C$", SGD: "S$" };

export function formatCents(cents: number, currency: string): string {
  const sym = SYMBOLS[currency.toUpperCase()];
  const abs = (Math.abs(cents) / 100).toFixed(2);
  return sym ? `${sym}${abs}` : `${abs} ${currency.toUpperCase()}`;
}

function q(text: string): string {
  return `“${text}”`;
}

function withGroup(line: string, group: string | null | undefined): string {
  return group ? `${line} · ${group}` : line;
}

function groupUrl(groupId: string | null | undefined): string {
  return groupId ? `/group?id=${encodeURIComponent(groupId)}` : "/balances";
}

/**
 * SplitEco sub → Paytrol user id, for the subs that belong to a Paytrol user.
 * Reads the identity link table and, as a fallback, Paytrol profiles.
 */
export async function paytrolUsersForSubs(db: D1Database, subs: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set([...subs].filter((s) => typeof s === "string" && s && !s.startsWith("frn_")))].slice(0, 200);
  const out = new Map<string, string>();
  if (list.length === 0) return out;
  const marks = list.map(() => "?").join(",");
  for (const sql of [
    `SELECT user_id, spliteco_sub FROM identity_spliteco_links WHERE spliteco_sub IN (${marks})`,
    `SELECT user_id, spliteco_sub FROM paytrol_profiles WHERE spliteco_sub IN (${marks})`,
  ]) {
    try {
      const res = await db.prepare(sql).bind(...list).all<{ user_id: string; spliteco_sub: string }>();
      for (const r of res.results ?? []) {
        if (r.spliteco_sub && r.user_id && !out.has(r.spliteco_sub)) out.set(r.spliteco_sub, r.user_id);
      }
    } catch {
      /* table missing (local) — try the next source */
    }
  }
  return out;
}

/** The name (first name) and currency the actor uses in Paytrol, from their profile. */
async function actorProfile(db: D1Database, actor: NotifyActor): Promise<{ name: string; currency: string }> {
  const fallback = actor.displayName.split(" ")[0] || actor.displayName || "Someone";
  try {
    const row = await db
      .prepare("SELECT display_name, currency FROM paytrol_profiles WHERE user_id = ?")
      .bind(actor.userId)
      .first<{ display_name: string | null; currency: string | null }>();
    const name = row?.display_name?.trim();
    return { name: name ? name.split(" ")[0] || name : fallback, currency: row?.currency || "INR" };
  } catch {
    return { name: fallback, currency: "INR" };
  }
}

async function actorName(db: D1Database, actor: NotifyActor): Promise<string> {
  return (await actorProfile(db, actor)).name;
}

// ── Storage ─────────────────────────────────────────────────────────────────

interface NotificationRow {
  id: string;
  type: PaytrolNotificationType;
  title: string;
  body: string;
  url: string | null;
  group_id: string | null;
  group_name: string | null;
  trip_id: string | null;
  settlement_id: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  amount_cents: number | null;
  currency: string | null;
  created_at: string;
  read_at: string | null;
}

function mapRow(r: NotificationRow): PaytrolNotification {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    url: r.url || "/home",
    groupId: r.group_id,
    groupName: r.group_name,
    tripId: r.trip_id,
    settlementId: r.settlement_id,
    actorUserId: r.actor_user_id,
    actorName: r.actor_name,
    amountCents: r.amount_cents,
    currency: r.currency,
    createdAt: r.created_at,
    readAt: r.read_at,
  };
}

export interface NewNotification {
  /** SplitEco sub of the person to tell. */
  recipientSub: string;
  type: PaytrolNotificationType;
  title: string;
  body: string;
  url: string;
  groupId?: string | null;
  groupName?: string | null;
  tripId?: string | null;
  settlementId?: string | null;
  actorUserId: string;
  actorName: string;
  amountCents?: number | null;
  currency?: string | null;
}

interface StoredNotification extends Omit<NewNotification, "recipientSub"> {
  id: string;
  recipientUserId: string;
}

async function loadDisabled(db: D1Database, userIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (userIds.length === 0) return out;
  const res = await db
    .prepare(`SELECT user_id, disabled_types FROM paytrol_notification_preferences WHERE user_id IN (${userIds.map(() => "?").join(",")})`)
    .bind(...userIds)
    .all<{ user_id: string; disabled_types: string }>();
  for (const r of res.results ?? []) {
    try {
      const list = JSON.parse(r.disabled_types) as unknown;
      out.set(r.user_id, new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []));
    } catch {
      out.set(r.user_id, new Set());
    }
  }
  return out;
}

export async function preferencesFor(db: D1Database, userId: string): Promise<PaytrolNotificationPreferences> {
  const disabled = (await loadDisabled(db, [userId])).get(userId) ?? new Set();
  const p = {} as PaytrolNotificationPreferences;
  for (const t of PAYTROL_NOTIFICATION_TYPES) p[t] = !disabled.has(t);
  return p;
}

/**
 * Store notifications: drops the actor, people without a Paytrol account,
 * duplicates and anyone who turned the type off; prunes rows older than 90
 * days; pushes; and announces `notification.new` on each recipient's hub.
 * Returns how many were written.
 */
export async function createNotifications(env: Env, db: D1Database, items: NewNotification[]): Promise<number> {
  if (items.length === 0) return 0;
  await ensureNotificationTables(db);
  configurePush(env);
  const users = await paytrolUsersForSubs(db, items.map((n) => n.recipientSub));
  const seen = new Set<string>();
  const candidates: StoredNotification[] = [];
  for (const { recipientSub, ...n } of items) {
    const recipientUserId = users.get(recipientSub);
    if (!recipientUserId || recipientUserId === n.actorUserId) continue;
    const key = `${recipientUserId}|${n.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...n, id: newId(), recipientUserId });
  }
  if (candidates.length === 0) return 0;
  const disabled = await loadDisabled(db, [...new Set(candidates.map((n) => n.recipientUserId))]);
  const keep = candidates.filter((n) => !disabled.get(n.recipientUserId)?.has(n.type));
  if (keep.length === 0) return 0;

  const now = new Date();
  const createdAt = now.toISOString();
  const statements = keep.map((n) =>
    db
      .prepare(
        `INSERT INTO paytrol_notifications (id, recipient_user_id, type, title, body, url, group_id, group_name,
           trip_id, settlement_id, actor_user_id, actor_name, amount_cents, currency, created_at, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(
        n.id,
        n.recipientUserId,
        n.type,
        n.title.slice(0, 200),
        n.body.slice(0, 400),
        n.url,
        n.groupId ?? null,
        n.groupName ?? null,
        n.tripId ?? null,
        n.settlementId ?? null,
        n.actorUserId,
        n.actorName,
        n.amountCents ?? null,
        n.currency ?? null,
        createdAt,
      ),
  );
  statements.push(db.prepare(`DELETE FROM paytrol_notifications WHERE created_at < ?`).bind(new Date(now.getTime() - RETENTION_MS).toISOString()));
  await db.batch(statements);

  await Promise.allSettled([
    pushTo(db, keep).catch((err) => console.warn("paytrol: push step failed", err)),
    ...keep.map((n) =>
      publishTo(env, [n.recipientUserId], { type: "notification.new", id: n.id, groupId: n.groupId ?? null, by: n.actorUserId }),
    ),
  ]);
  return keep.length;
}

/** Announce a change to the Paytrol users behind these subs and to the actor's other devices. */
export async function publishToSubs(
  env: Env,
  db: D1Database,
  subs: Iterable<string>,
  actorUserId: string,
  event: RealtimeEvent,
): Promise<void> {
  if (!env.REALTIME_HUB) return;
  const users = await paytrolUsersForSubs(db, subs);
  await publishTo(env, [actorUserId, ...users.values()], { ...event, by: actorUserId });
}

// ── Emitters (called after SplitEco succeeded; never throw into the request) ──

export interface TripLike {
  id: string;
  name: string | null;
  distanceKm: number;
  totalCost: number;
  /** null → the actor's profile currency. */
  currency: string | null;
  groupId: string | null;
  groupName: string | null;
  participants: Array<{ sub: string; shareAmount: number }>;
}

export async function notifyTrip(
  env: Env,
  db: D1Database,
  kind: "trip_added" | "trip_updated" | "trip_deleted",
  trip: TripLike,
  actor: NotifyActor,
  /** Extra subs to tell (e.g. riders removed by an edit). */
  alsoSubs: string[] = [],
): Promise<void> {
  const profile = await actorProfile(db, actor);
  const aName = profile.name;
  const currency = trip.currency || profile.currency;
  const label = trip.name || `${trip.distanceKm} km trip`;
  const totalCents = Math.round(trip.totalCost * 100);
  const shareOf = new Map(trip.participants.map((p) => [p.sub, Math.round(p.shareAmount * 100)]));
  const subs = [...new Set([...trip.participants.map((p) => p.sub), ...alsoSubs])];
  const verb = kind === "trip_added" ? "added" : kind === "trip_updated" ? "updated" : "deleted";
  const url = trip.groupId ? groupUrl(trip.groupId) : kind === "trip_deleted" ? "/balances" : "/history";

  await createNotifications(
    env,
    db,
    subs.map((sub) => {
      const share = shareOf.get(sub);
      const line =
        kind === "trip_deleted"
          ? `${formatCents(totalCents, currency)} total`
          : share === undefined
            ? "You're no longer on this trip"
            : kind === "trip_added"
              ? `Your share ${formatCents(share, currency)}`
              : `Your share is now ${formatCents(share, currency)}`;
      return {
        recipientSub: sub,
        type: kind,
        title: `${aName} ${verb} ${q(label)}`,
        body: withGroup(line, trip.groupName),
        url,
        groupId: trip.groupId,
        groupName: trip.groupName,
        tripId: trip.id,
        actorUserId: actor.userId,
        actorName: aName,
        amountCents: share ?? totalCents,
        currency,
      };
    }),
  );
}

export interface PaymentLike {
  id: string;
  groupId: string | null;
  fromUserId: string;
  toUserId: string;
  currency: string;
  amountCents: number;
}

export async function notifyPayment(env: Env, db: D1Database, s: PaymentLike, actor: NotifyActor, actorSub: string | null): Promise<void> {
  const aName = await actorName(db, actor);
  const money = formatCents(s.amountCents, s.currency);
  await createNotifications(
    env,
    db,
    [s.fromUserId, s.toUserId].map((sub) => {
      let title: string;
      if (sub === s.toUserId) {
        title = s.fromUserId === actorSub ? `${aName} paid you ${money}` : `${aName} recorded a ${money} payment to you`;
      } else {
        title = s.toUserId === actorSub ? `${aName} recorded your ${money} payment` : `${aName} recorded a ${money} payment from you`;
      }
      return {
        recipientSub: sub,
        type: "payment_recorded" as const,
        title,
        body: "Payment recorded in Paytrol",
        url: "/balances",
        groupId: s.groupId,
        settlementId: s.id,
        actorUserId: actor.userId,
        actorName: aName,
        amountCents: s.amountCents,
        currency: s.currency,
      };
    }),
  );
}

export async function notifyMemberAdded(
  env: Env,
  db: D1Database,
  group: { id: string; name: string },
  addedSubs: string[],
  actor: NotifyActor,
): Promise<void> {
  if (addedSubs.length === 0) return;
  const aName = await actorName(db, actor);
  await createNotifications(
    env,
    db,
    addedSubs.map((sub) => ({
      recipientSub: sub,
      type: "member_added" as const,
      title: `${aName} added you to ${q(group.name || "a group")}`,
      body: "You can now split fuel for trips in this group",
      url: groupUrl(group.id),
      groupId: group.id,
      groupName: group.name,
      actorUserId: actor.userId,
      actorName: aName,
    })),
  );
}

// ── Routes ──────────────────────────────────────────────────────────────────

function encodeCursor(createdAt: string, id: string): string {
  return btoa(`${createdAt}|${id}`).replace(/=+$/, "");
}

function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  try {
    const raw = atob(cursor);
    const i = raw.indexOf("|");
    if (i <= 0) return null;
    return { createdAt: raw.slice(0, i), id: raw.slice(i + 1) };
  } catch {
    return null;
  }
}

async function unreadCount(db: D1Database, userId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM paytrol_notifications WHERE recipient_user_id = ? AND read_at IS NULL AND created_at >= ?`)
    .bind(userId, new Date(Date.now() - RETENTION_MS).toISOString())
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

const NOTIFICATION_PATHS = new Set([
  "/v1/paytrol/notifications",
  "/v1/paytrol/notifications/read",
  "/v1/paytrol/notification-preferences",
  "/v1/paytrol/push/key",
  "/v1/paytrol/push/subscriptions",
  "/v1/paytrol/push/test",
  "/v1/paytrol/reminders",
]);

export function isNotificationPath(pathname: string): boolean {
  return NOTIFICATION_PATHS.has(pathname);
}

/** Every inbox, preference, push and reminder route. Call only when isNotificationPath(). */
export async function handleNotificationRoute(
  request: Request,
  env: Env,
  db: D1Database,
  pathname: string,
  actor: NotifyActor,
  spliteco: NotifySpliteco,
  requestId: string,
): Promise<Response> {
  await ensureNotificationTables(db);
  configurePush(env);
  const method = request.method;
  const notAllowed = () => errorResponse("unsupported", "Method not allowed", 405, requestId);

  switch (pathname) {
    case "/v1/paytrol/notifications":
      return method === "GET" ? listNotifications(new URL(request.url), db, actor, requestId) : notAllowed();
    case "/v1/paytrol/notifications/read":
      return method === "POST" ? markRead(request, db, actor, requestId) : notAllowed();
    case "/v1/paytrol/notification-preferences":
      if (method === "GET") return successResponse({ preferences: await preferencesFor(db, actor.userId) }, requestId);
      if (method === "PUT" || method === "PATCH") return setPreferences(request, db, actor, requestId);
      return notAllowed();
    case "/v1/paytrol/push/key":
      if (method !== "GET") return notAllowed();
      if (!pushKey) return errorResponse("push_unavailable", "Phone notifications aren't set up on this server yet", 503, requestId);
      return successResponse({ publicKey: vapidPublicKey(pushKey) }, requestId);
    case "/v1/paytrol/push/subscriptions":
      if (method === "POST") return savePushSubscription(request, db, actor, requestId);
      if (method === "DELETE") return deletePushSubscription(request, db, actor, requestId);
      return notAllowed();
    case "/v1/paytrol/push/test":
      return method === "POST" ? sendTestPush(db, actor, requestId) : notAllowed();
    case "/v1/paytrol/reminders":
      return method === "POST" ? sendReminder(request, env, db, actor, spliteco, requestId) : notAllowed();
    default:
      return errorResponse("not_found", `Unknown Paytrol route: ${pathname}`, 404, requestId);
  }
}

async function listNotifications(url: URL, db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit))) : 50;
  const cursorParam = url.searchParams.get("cursor");
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) return validationError(requestId, { cursor: ["Invalid cursor"] });

  const since = new Date(Date.now() - RETENTION_MS).toISOString();
  const res = cursor
    ? await db
        .prepare(
          `SELECT * FROM paytrol_notifications WHERE recipient_user_id = ? AND created_at >= ?
             AND (created_at < ? OR (created_at = ? AND id < ?))
           ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(actor.userId, since, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1)
        .all<NotificationRow>()
    : await db
        .prepare(
          `SELECT * FROM paytrol_notifications WHERE recipient_user_id = ? AND created_at >= ?
           ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(actor.userId, since, limit + 1)
        .all<NotificationRow>();
  const rows = res.results ?? [];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null;
  return successResponse({ notifications: page.map(mapRow), unreadCount: await unreadCount(db, actor.userId), nextCursor }, requestId);
}

async function markRead(request: Request, db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  const body = await readJson<{ ids?: unknown; all?: unknown }>(request);
  if (!body) return validationError(requestId, { body: ["Invalid JSON"] });
  const now = new Date().toISOString();
  if (body.all === true) {
    await db
      .prepare(`UPDATE paytrol_notifications SET read_at = ? WHERE recipient_user_id = ? AND read_at IS NULL`)
      .bind(now, actor.userId)
      .run();
  } else if (Array.isArray(body.ids)) {
    const ids = body.ids.filter((x): x is string => typeof x === "string").slice(0, 500);
    if (ids.length > 0) {
      await db
        .prepare(
          `UPDATE paytrol_notifications SET read_at = ? WHERE recipient_user_id = ? AND read_at IS NULL
             AND id IN (${ids.map(() => "?").join(",")})`,
        )
        .bind(now, actor.userId, ...ids)
        .run();
    }
  } else {
    return validationError(requestId, { ids: ["Pass ids or all: true"] });
  }
  return successResponse({ unreadCount: await unreadCount(db, actor.userId) }, requestId);
}

async function setPreferences(request: Request, db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) return validationError(requestId, { body: ["Invalid JSON"] });
  // Accept `{ preferences: {...} }` or the bare map.
  const patch = (body.preferences && typeof body.preferences === "object" ? body.preferences : body) as Record<string, unknown>;
  if (!patch || Array.isArray(patch)) return validationError(requestId, { preferences: ["preferences must be an object"] });
  const valid = new Set<string>(PAYTROL_NOTIFICATION_TYPES);
  for (const [k, v] of Object.entries(patch)) {
    if (!valid.has(k)) return validationError(requestId, { preferences: [`Unknown notification type: ${k}`] });
    if (typeof v !== "boolean") return validationError(requestId, { preferences: [`${k} must be true or false`] });
  }
  const next = { ...(await preferencesFor(db, actor.userId)), ...(patch as Partial<PaytrolNotificationPreferences>) };
  const disabled = PAYTROL_NOTIFICATION_TYPES.filter((t) => !next[t]);
  await db
    .prepare(
      `INSERT INTO paytrol_notification_preferences (user_id, disabled_types, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET disabled_types = excluded.disabled_types, updated_at = excluded.updated_at`,
    )
    .bind(actor.userId, JSON.stringify(disabled), new Date().toISOString())
    .run();
  return successResponse({ preferences: next }, requestId);
}

async function sendReminder(
  request: Request,
  env: Env,
  db: D1Database,
  actor: NotifyActor,
  spliteco: NotifySpliteco,
  requestId: string,
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  if (!body) return validationError(requestId, { body: ["Invalid JSON"] });
  const toUserId = typeof body.toUserId === "string" ? body.toUserId.trim() : "";
  if (!toUserId) return validationError(requestId, { toUserId: ["toUserId is required"] });
  const amountCents = body.amountCents;
  if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
    return validationError(requestId, { amountCents: ["amountCents must be a positive integer"] });
  }
  const currency =
    typeof body.currency === "string" && /^[A-Za-z]{3}$/.test(body.currency.trim()) ? body.currency.trim().toUpperCase() : null;
  if (!currency) return validationError(requestId, { currency: ["currency must be a 3-letter code"] });
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 280) : "";
  const wantedGroupId = typeof body.groupId === "string" && body.groupId.trim() ? body.groupId.trim() : null;

  const mySub = await spliteco.resolveSub();
  if (!mySub) return errorResponse("spliteco_not_linked", "Sign in with SplitEco to send reminders.", 412, requestId);
  if (toUserId === mySub) return validationError(requestId, { toUserId: ["You can't remind yourself"] });

  // They must share a SplitEco group with you (the given one, when named).
  const groups = await spliteco.listGroups();
  if (!groups.ok) return errorResponse("service_unavailable", groups.error.message, 503, requestId);
  const shared = groups.value.filter(
    (g) => (!wantedGroupId || g.id === wantedGroupId) && g.members.some((m) => m.userId === mySub) && g.members.some((m) => m.userId === toUserId),
  );
  if (shared.length === 0) {
    return errorResponse("forbidden", "You don't share a group with this person", 403, requestId);
  }
  const group = wantedGroupId ? shared[0]! : null;

  const recipient = (await paytrolUsersForSubs(db, [toUserId])).get(toUserId);
  if (!recipient) return successResponse({ sent: false, reason: "not_on_paytrol" }, requestId);
  if (!(await preferencesFor(db, recipient)).reminder) return successResponse({ sent: false, reason: "disabled" }, requestId);

  const recent = await db
    .prepare(
      `SELECT 1 AS ok FROM paytrol_notifications WHERE type = 'reminder' AND recipient_user_id = ? AND actor_user_id = ? AND created_at >= ? LIMIT 1`,
    )
    .bind(recipient, actor.userId, new Date(Date.now() - REMINDER_WINDOW_MS).toISOString())
    .first<{ ok: number }>();
  if (recent) return errorResponse("rate_limited", "You already reminded this person in the last hour", 429, requestId);

  const aName = await actorName(db, actor);
  const money = formatCents(amountCents, currency);
  const sent = await createNotifications(env, db, [
    {
      recipientSub: toUserId,
      type: "reminder",
      title: `${aName} reminded you to pay ${money}`,
      body: withGroup(note || "Settle up when you can", group?.name),
      url: "/balances",
      groupId: group?.id ?? null,
      groupName: group?.name ?? null,
      actorUserId: actor.userId,
      actorName: aName,
      amountCents,
      currency,
    },
  ]);
  return successResponse(sent > 0 ? { sent: true } : { sent: false, reason: "disabled" }, requestId);
}

function newSubId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `psh_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function savePushSubscription(request: Request, db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  const body = await readJson<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }>(request);
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh : "";
  const auth = typeof body?.keys?.auth === "string" ? body.keys.auth : "";
  if (!/^https:\/\/[^\s]{8,}$/.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    return validationError(requestId, { endpoint: ["A browser push subscription is required"] });
  }
  // An endpoint is one browser: it moves to whoever signed in there last.
  await db
    .prepare(
      `INSERT INTO paytrol_push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         user_agent = excluded.user_agent`,
    )
    .bind(newSubId(), actor.userId, endpoint, p256dh, auth, (request.headers.get("user-agent") ?? "").slice(0, 200), new Date().toISOString())
    .run();
  return successResponse({ subscribed: true }, requestId, 201);
}

async function deletePushSubscription(request: Request, db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  const body = await readJson<{ endpoint?: unknown }>(request);
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  if (endpoint) {
    await db.prepare(`DELETE FROM paytrol_push_subscriptions WHERE endpoint = ? AND user_id = ?`).bind(endpoint, actor.userId).run();
  }
  return successResponse({ subscribed: false }, requestId);
}

/** Send yourself a test notification on every device you turned push on in. */
async function sendTestPush(db: D1Database, actor: NotifyActor, requestId: string): Promise<Response> {
  if (!pushKey) return errorResponse("push_unavailable", "Phone notifications aren't set up on this server yet", 503, requestId);
  const subs =
    (
      await db
        .prepare(`SELECT id, endpoint, p256dh, auth FROM paytrol_push_subscriptions WHERE user_id = ?`)
        .bind(actor.userId)
        .all<PushSubscriptionRow>()
    ).results ?? [];
  if (subs.length === 0) return errorResponse("not_found", "Turn on notifications on this device first", 404, requestId);
  const gone = await sendPush(pushKey, pushSubject, subs, {
    title: "Paytrol notifications are on",
    body: "You'll hear here when someone adds a trip or pays you.",
    url: "/home",
    tag: "test",
  });
  if (gone.length) {
    await db.prepare(`DELETE FROM paytrol_push_subscriptions WHERE id IN (${gone.map(() => "?").join(",")})`).bind(...gone).run();
  }
  return successResponse({ sent: subs.length - gone.length }, requestId);
}
