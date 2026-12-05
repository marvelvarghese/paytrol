"use client";

import type {
  FuelType,
  PaytrolBalancesResponse,
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolNotificationPreferences,
  PaytrolNotificationsPage,
  PaytrolProfile,
  PaytrolPushSubscriptionInput,
  PaytrolSettlement,
  PaytrolTrip,
  PaytrolVehicle,
  SendPaytrolReminderRequest,
  SendPaytrolReminderResponse,
  SettlementMethod,
  SplitMode,
} from "@saas/contracts/paytrol";

export class PaytrolApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "PaytrolApiError";
  }
}

export function createPaytrolApi(baseUrl: string, token: string | null) {
  const origin = baseUrl.replace(/\/+$/, "");

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("accept", "application/json");
    if (init.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }

    const res = await fetch(`${origin}${path}`, { ...init, headers });
    let json: { data?: T; error?: { code?: string; message?: string } } | null = null;
    try {
      json = (await res.json()) as { data?: T; error?: { code?: string; message?: string } };
    } catch {
      json = null;
    }

    if (!res.ok) {
      throw new PaytrolApiError(
        json?.error?.message || `Request failed (${res.status})`,
        res.status,
        json?.error?.code || "request_failed",
      );
    }
    return (json?.data ?? json) as T;
  }

  return {
    getProfile: () => request<{ profile: PaytrolProfile }>("/v1/paytrol/profile").then((d) => d.profile),
    updateProfile: (body: {
      displayName?: string;
      defaultFuelType?: FuelType;
      currency?: string;
      lastFuelPrice?: number;
      defaultGroupId?: string | null;
    }) =>
      request<{ profile: PaytrolProfile }>("/v1/paytrol/profile", {
        method: "POST",
        body: JSON.stringify(body),
      }).then((d) => d.profile),

    listGroups: () => request<{ groups: PaytrolGroup[] }>("/v1/paytrol/groups").then((d) => d.groups),
    listAllGroups: () =>
      request<{ groups: PaytrolGroup[]; trackedIds: string[] }>("/v1/paytrol/groups?scope=all"),
    trackGroup: (groupId: string) =>
      request<{ group: PaytrolGroup; tracked: boolean }>(
        `/v1/paytrol/groups/${encodeURIComponent(groupId)}/track`,
        { method: "POST" },
      ),
    untrackGroup: (groupId: string) =>
      request<{ groupId: string; tracked: boolean }>(
        `/v1/paytrol/groups/${encodeURIComponent(groupId)}/track`,
        { method: "DELETE" },
      ),
    createGroup: (name: string) =>
      request<{ group: PaytrolGroup }>("/v1/paytrol/groups", {
        method: "POST",
        body: JSON.stringify({ name }),
      }).then((d) => d.group),
    renameGroup: (groupId: string, name: string) =>
      request<{ group: PaytrolGroup }>(`/v1/paytrol/groups/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      }).then((d) => d.group),
    addGroupMember: (groupId: string, input: { displayName?: string; email?: string }) =>
      request<{ group: PaytrolGroup }>(`/v1/paytrol/groups/${encodeURIComponent(groupId)}/members`, {
        method: "POST",
        body: JSON.stringify(input),
      }).then((d) => d.group),
    removeGroupMember: (groupId: string, memberSub: string) =>
      request<{ group: PaytrolGroup }>(
        `/v1/paytrol/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberSub)}`,
        { method: "DELETE" },
      ).then((d) => d.group),

    listTrips: () => request<{ trips: PaytrolTrip[] }>("/v1/paytrol/trips").then((d) => d.trips),
    createTrip: (body: {
      splitecoGroupId: string | null;
      photoId?: string | null;
      distanceKm: number;
      avgMileageKmpl: number;
      fuelPricePerLiter: number;
      splitMode: SplitMode;
      participants: Array<{
        sub: string;
        displayName?: string;
        customPercentage?: number | null;
        customKm?: number | null;
      }>;
      name?: string | null;
      tripDate?: string | null;
    }) =>
      request<{ trip: PaytrolTrip }>("/v1/paytrol/trips", {
        method: "POST",
        body: JSON.stringify(body),
      }).then((d) => d.trip),
    updateTrip: (
      tripId: string,
      body: {
        distanceKm: number;
        avgMileageKmpl: number;
        fuelPricePerLiter: number;
        splitMode?: SplitMode;
        participants: Array<{
          sub: string;
          displayName?: string;
          customPercentage?: number | null;
          customKm?: number | null;
        }>;
        name?: string | null;
        tripDate?: string | null;
      },
    ) =>
      request<{ trip: PaytrolTrip }>(`/v1/paytrol/trips/${encodeURIComponent(tripId)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }).then((d) => d.trip),
    deleteTrip: (tripId: string) =>
      request<{ id: string }>(`/v1/paytrol/trips/${encodeURIComponent(tripId)}`, {
        method: "DELETE",
      }),

    getBalances: () => request<PaytrolBalancesResponse>("/v1/paytrol/balances"),

    listVehicles: () => request<{ vehicles: PaytrolVehicle[] }>("/v1/paytrol/vehicles").then((d) => d.vehicles),
    createVehicle: (body: {
      name: string;
      fuelType: FuelType;
      defaultMileage?: number;
      defaultPrice?: number;
      isDefault?: boolean;
    }) =>
      request<{ vehicle: PaytrolVehicle }>("/v1/paytrol/vehicles", {
        method: "POST",
        body: JSON.stringify(body),
      }).then((d) => d.vehicle),
    updateVehicle: (
      vehicleId: string,
      body: {
        name?: string;
        fuelType?: FuelType;
        defaultMileage?: number;
        defaultPrice?: number;
        isDefault?: boolean;
      },
    ) =>
      request<{ vehicle: PaytrolVehicle }>(`/v1/paytrol/vehicles/${encodeURIComponent(vehicleId)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }).then((d) => d.vehicle),
    deleteVehicle: (vehicleId: string) =>
      request<{ id: string }>(`/v1/paytrol/vehicles/${encodeURIComponent(vehicleId)}`, {
        method: "DELETE",
      }),

    createSettlement: (body: {
      groupId: string | null;
      fromUserId: string;
      toUserId: string;
      amountCents: number;
      currency: string;
      paymentMethod: SettlementMethod;
      note?: string;
      /**
       * One per settle-up attempt; reuse it when retrying the same payment so
       * SplitEco never records it twice (e.g. `crypto.randomUUID()` made when
       * the sheet opens).
       */
      idempotencyKey?: string;
    }) =>
      request<{ settlement: PaytrolSettlement }>("/v1/paytrol/settlements", {
        method: "POST",
        body: JSON.stringify(body),
      }).then((d) => d.settlement),

    // ── Notifications (TSK-10) ──
    listNotifications: (opts: { limit?: number; cursor?: string | null } = {}) => {
      const qs = new URLSearchParams();
      if (opts.limit) qs.set("limit", String(opts.limit));
      if (opts.cursor) qs.set("cursor", opts.cursor);
      const tail = qs.toString();
      return request<PaytrolNotificationsPage>(`/v1/paytrol/notifications${tail ? `?${tail}` : ""}`);
    },
    markNotificationsRead: (target: { ids: string[] } | { all: true }) =>
      request<{ unreadCount: number }>("/v1/paytrol/notifications/read", {
        method: "POST",
        body: JSON.stringify(target),
      }),
    getNotificationPreferences: () =>
      request<{ preferences: PaytrolNotificationPreferences }>("/v1/paytrol/notification-preferences").then(
        (d) => d.preferences,
      ),
    updateNotificationPreferences: (patch: Partial<PaytrolNotificationPreferences>) =>
      request<{ preferences: PaytrolNotificationPreferences }>("/v1/paytrol/notification-preferences", {
        method: "PUT",
        body: JSON.stringify({ preferences: patch }),
      }).then((d) => d.preferences),
    /** Throws PaytrolApiError 503 `push_unavailable` when the server has no VAPID key. */
    getPushKey: () => request<{ publicKey: string }>("/v1/paytrol/push/key").then((d) => d.publicKey),
    savePushSubscription: (sub: PaytrolPushSubscriptionInput) =>
      request<{ subscribed: boolean }>("/v1/paytrol/push/subscriptions", {
        method: "POST",
        body: JSON.stringify(sub),
      }),
    deletePushSubscription: (endpoint: string) =>
      request<{ subscribed: boolean }>("/v1/paytrol/push/subscriptions", {
        method: "DELETE",
        body: JSON.stringify({ endpoint }),
      }),
    sendTestPush: () => request<{ sent: number }>("/v1/paytrol/push/test", { method: "POST" }),
    /** `toUserId` is the SplitEco sub. 429 `rate_limited` when reminded in the last hour. */
    sendReminder: (body: SendPaytrolReminderRequest) =>
      request<SendPaytrolReminderResponse>("/v1/paytrol/reminders", {
        method: "POST",
        body: JSON.stringify(body),
      }),

    extractDashboard: (file: File) => {
      const form = new FormData();
      form.append("photo", file);
      return request<{ extraction: PaytrolExtractionResult }>("/v1/paytrol/extract", {
        method: "POST",
        body: form,
      }).then((d) => d.extraction);
    },
  };
}

export function currencySymbol(code: string): string {
  switch ((code || "INR").toUpperCase()) {
    case "INR":
      return "₹";
    case "USD":
      return "$";
    case "EUR":
      return "€";
    case "GBP":
      return "£";
    default:
      return `${code} `;
  }
}

export function formatMoney(amount: number, currency = "INR"): string {
  const sym = currencySymbol(currency);
  return `${sym}${amount.toFixed(2)}`;
}
