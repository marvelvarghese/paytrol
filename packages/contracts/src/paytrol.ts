// Wire contracts for Paytrol (SplitEco-connected mobile-native fuel cost splitter).

export type FuelType = "petrol" | "diesel" | "electric";
export type SplitMode = "equal" | "custom" | "distance";
export type ExtractionConfidence = "high" | "medium" | "low";
export type SettlementMethod = "upi" | "cash" | "bank_transfer";

export interface PaytrolVehicle {
  id: string;
  name: string;
  fuelType: FuelType;
  /** km/L for petrol/diesel, km/kWh for electric */
  defaultMileage: number;
  /** price/L for petrol/diesel, price/kWh for electric */
  defaultPrice: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaytrolSettlement {
  id: string;
  groupId: string | null;
  fromUserId: string;
  toUserId: string;
  currency: string;
  amountCents: number;
  paymentMethod: SettlementMethod;
  note: string | null;
  settledAt: string;
}

export interface DetectedDashboardTrip {
  label: string;
  distanceKm: number;
  isFromStart: boolean;
}

export interface PaytrolProfile {
  userId: string;
  splitecoSub: string | null;
  email: string;
  displayName: string;
  photoUrl: string | null;
  defaultFuelType: FuelType;
  currency: string;
  lastFuelPrice: number;
  defaultGroupId: string | null;
  splitecoConnected: boolean;
  splitecoWebUrl: string | null;
  splitecoHomeOrgSlug: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePaytrolProfileRequest {
  displayName?: string;
  defaultFuelType?: FuelType;
  currency?: string;
  lastFuelPrice?: number;
  defaultGroupId?: string | null;
}

export interface PaytrolGroupMember {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl?: string | null;
  role: "admin" | "member";
  isPlaceholder: boolean;
}

export interface PaytrolGroup {
  id: string;
  orgId: string;
  name: string;
  type: string;
  members: PaytrolGroupMember[];
}

export interface PaytrolTripParticipant {
  sub: string;
  displayName: string;
  email: string | null;
  shareAmount: number;
  customPercentage: number | null;
  customKm?: number | null;
}

export interface PaytrolTrip {
  id: string;
  creatorUid: string;
  creatorSub: string;
  creatorName: string;
  splitecoGroupId: string | null;
  splitecoGroupName: string;
  splitecoExpenseId: string | null;
  changedInSpliteco: boolean;
  name: string | null;
  tripDate: string | null;
  photoUrl: string | null;
  distanceKm: number;
  avgMileageKmpl: number;
  fuelPricePerLiter: number;
  fuelUsedLiters: number;
  totalCost: number;
  splitMode: SplitMode;
  participants: PaytrolTripParticipant[];
  createdAt: string;
  updatedAt: string;
}

export interface PaytrolExtractionResult {
  photoId: string | null;
  photoUrl: string | null;
  distanceKm: number;
  avgMileageKmpl: number;
  odometerKm?: number | null;
  detectedTrips?: DetectedDashboardTrip[];
  confidenceDistance: ExtractionConfidence;
  confidenceMileage: ExtractionConfidence;
  rawText: string;
  manualFallback?: boolean;
  message?: string;
}

export interface PaytrolGroupBalanceSummary {
  groupId: string;
  groupName: string;
  splitecoUrl: string | null;
  members: Array<{
    userId: string;
    displayName: string;
    balances: Array<{ currency: string; amountCents: number }>;
  }>;
  transfers: Array<{
    fromUserId: string;
    fromName: string;
    fromAvatarUrl?: string | null;
    toUserId: string;
    toName: string;
    toAvatarUrl?: string | null;
    toUpiId?: string | null;
    currency: string;
    amountCents: number;
  }>;
}

export interface PaytrolBalancesResponse {
  currentSub: string | null;
  splitecoWebUrl: string | null;
  groups: PaytrolGroupBalanceSummary[];
}

/** POST /v1/paytrol/settlements */
export interface RecordPaytrolSettlementRequest {
  groupId: string | null;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  currency: string;
  paymentMethod: SettlementMethod;
  note?: string;
  /**
   * Client-generated key (one per settle-up attempt, reused on retry). Sent to
   * SplitEco as its idempotency-key so a retried request never records the
   * payment twice. 8–128 chars of [A-Za-z0-9_-].
   */
  idempotencyKey?: string;
}

// ── Notifications (TSK-10) ─────────────────────────────────────────────────

export const PAYTROL_NOTIFICATION_TYPES = [
  "trip_added",
  "trip_updated",
  "trip_deleted",
  "payment_recorded",
  "reminder",
  "member_added",
] as const;

export type PaytrolNotificationType = (typeof PAYTROL_NOTIFICATION_TYPES)[number];

export interface PaytrolNotification {
  id: string;
  type: PaytrolNotificationType;
  title: string;
  body: string;
  /** In-app path to open on tap (e.g. "/history", "/group?id=…"). */
  url: string;
  groupId: string | null;
  groupName: string | null;
  tripId: string | null;
  settlementId: string | null;
  /** The Paytrol user who caused it. */
  actorUserId: string | null;
  actorName: string | null;
  amountCents: number | null;
  currency: string | null;
  createdAt: string;
  readAt: string | null;
}

/** GET /v1/paytrol/notifications?limit&cursor */
export interface PaytrolNotificationsPage {
  notifications: PaytrolNotification[];
  unreadCount: number;
  nextCursor: string | null;
}

/** POST /v1/paytrol/notifications/read — `{ ids }` or `{ all: true }`. */
export type MarkPaytrolNotificationsReadRequest = { ids: string[] } | { all: true };

/** GET/PUT /v1/paytrol/notification-preferences — every type, true = on. */
export type PaytrolNotificationPreferences = Record<PaytrolNotificationType, boolean>;

/** POST /v1/paytrol/reminders. `toUserId` is a SplitEco sub. */
export interface SendPaytrolReminderRequest {
  toUserId: string;
  amountCents: number;
  currency: string;
  note?: string;
  groupId?: string | null;
}

export interface SendPaytrolReminderResponse {
  sent: boolean;
  /** Why nothing was sent: "not_on_paytrol" | "disabled". */
  reason?: string;
}

/** GET /v1/paytrol/push/key (503 when push isn't configured on the server). */
export interface PaytrolPushKeyResponse {
  publicKey: string;
}

export interface PaytrolPushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Messages on the GET /v1/realtime WebSocket (subprotocols ["paytrol", token]). */
export type PaytrolRealtimeEventType =
  | "hello"
  | "reset"
  | "trip.added"
  | "trip.updated"
  | "trip.deleted"
  | "payment.added"
  | "group.changed"
  | "notification.new";

export interface PaytrolRealtimeEvent {
  type: PaytrolRealtimeEventType | (string & {});
  seq?: number;
  at?: string;
  groupId?: string | null;
  id?: string | null;
  /** Paytrol user id of whoever caused it. */
  by?: string | null;
}
