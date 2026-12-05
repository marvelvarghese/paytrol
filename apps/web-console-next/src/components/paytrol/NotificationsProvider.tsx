"use client";

import * as React from "react";
import type { PaytrolNotification } from "@saas/contracts/paytrol";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { resyncPush } from "@/lib/paytrol-push";
import { useRealtime, type RealtimeMessage, type RealtimeStatus } from "@/lib/paytrol-realtime";

/**
 * Paytrol's inbox + live channel (TSK-10). Mount once, inside the session,
 * around the signed-in app. It opens the realtime WebSocket, keeps the
 * notification list and unread count fresh, and lets pages react to live
 * events (reload trips on `trip.*`, balances on `payment.added`, groups on
 * `group.changed`).
 */
/** Paytrol's own screens (the rest of this Next app is the console). */
const PAYTROL_ROUTES = ["/home", "/history", "/friends", "/group", "/balances", "/profile", "/setup"];

export interface NotificationsContextValue {
  /** Live channel state: "connecting" | "live" | "offline". */
  status: RealtimeStatus;
  notifications: PaytrolNotification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  /** Reload the first page of the inbox. */
  refresh: () => Promise<void>;
  /** Load the next (older) page. */
  loadMore: () => Promise<void>;
  /** Mark some notifications read, or all of them. */
  markRead: (target: string[] | "all") => Promise<void>;
  /** Subscribe to every live event; returns an unsubscribe function. */
  onEvent: (listener: (event: RealtimeMessage) => void) => () => void;
  /** Subscribe to notifications that just arrived (for a toast); returns an unsubscribe function. */
  onNotification: (listener: (notification: PaytrolNotification) => void) => () => void;
}

const noop = async () => undefined;
const FALLBACK: NotificationsContextValue = {
  status: "offline",
  notifications: [],
  unreadCount: 0,
  loading: false,
  error: null,
  hasMore: false,
  refresh: noop,
  loadMore: noop,
  markRead: noop,
  onEvent: () => () => undefined,
  onNotification: () => () => undefined,
};

const Ctx = React.createContext<NotificationsContextValue | null>(null);

const PAGE = 30;

export function NotificationsProvider({
  children,
  onNewNotification,
}: {
  children: React.ReactNode;
  /** Called for each notification that arrives while the app is open (e.g. show a toast). */
  onNewNotification?: (notification: PaytrolNotification) => void;
}) {
  const { target, token: sessionToken } = useSession();
  // Only the Paytrol app connects: the console's other pages share this
  // provider tree but must not open a socket, load the inbox or touch push.
  const pathname = usePathname() ?? "";
  const onPaytrol = PAYTROL_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  const token = onPaytrol ? sessionToken : null;
  const tokenRef = React.useRef(token);
  tokenRef.current = token;
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [notifications, setNotifications] = React.useState<PaytrolNotification[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cursor, setCursor] = React.useState<string | null>(null);

  const eventListeners = React.useRef(new Set<(e: RealtimeMessage) => void>());
  const notificationListeners = React.useRef(new Set<(n: PaytrolNotification) => void>());
  const onNewRef = React.useRef(onNewNotification);
  onNewRef.current = onNewNotification;
  const knownIds = React.useRef(new Set<string>());
  const primed = React.useRef(false);

  const refresh = React.useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const asked = token;
      const page = await api.listNotifications({ limit: PAGE });
      if (tokenRef.current !== asked) return; // signed out or switched account meanwhile
      const fresh = primed.current ? page.notifications.filter((n) => !knownIds.current.has(n.id) && !n.readAt) : [];
      for (const n of page.notifications) knownIds.current.add(n.id);
      primed.current = true;
      setNotifications((prev) => {
        // Keep older pages already loaded below the fresh first page.
        const firstIds = new Set(page.notifications.map((n) => n.id));
        const last = page.notifications[page.notifications.length - 1];
        const older = last ? prev.filter((n) => !firstIds.has(n.id) && n.createdAt < last.createdAt) : [];
        return [...page.notifications, ...older];
      });
      setUnreadCount(page.unreadCount);
      setCursor((c) => (c === null || page.nextCursor === null ? page.nextCursor : c));
      setError(null);
      for (const n of fresh.reverse()) {
        onNewRef.current?.(n);
        for (const l of notificationListeners.current) l(n);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load notifications");
    } finally {
      setLoading(false);
    }
  }, [api, token]);

  const loadMore = React.useCallback(async () => {
    if (!token || !cursor) return;
    setLoading(true);
    try {
      const asked = token;
      const page = await api.listNotifications({ limit: PAGE, cursor });
      if (tokenRef.current !== asked) return;
      for (const n of page.notifications) knownIds.current.add(n.id);
      setNotifications((prev) => {
        const have = new Set(prev.map((n) => n.id));
        return [...prev, ...page.notifications.filter((n) => !have.has(n.id))];
      });
      setUnreadCount(page.unreadCount);
      setCursor(page.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load notifications");
    } finally {
      setLoading(false);
    }
  }, [api, token, cursor]);

  const markRead = React.useCallback(
    async (targetIds: string[] | "all") => {
      if (!token) return;
      const now = new Date().toISOString();
      const ids = targetIds === "all" ? null : new Set(targetIds);
      if (ids && ids.size === 0) return;
      // Optimistic: clear the dots now, settle the count from the server.
      setNotifications((prev) => prev.map((n) => (!n.readAt && (!ids || ids.has(n.id)) ? { ...n, readAt: now } : n)));
      setUnreadCount((c) => (ids ? Math.max(0, c - ids.size) : 0));
      try {
        const res = await api.markNotificationsRead(ids ? { ids: [...ids] } : { all: true });
        setUnreadCount(res.unreadCount);
      } catch {
        void refresh();
      }
    },
    [api, token, refresh],
  );

  // First load + a reset when the account changes.
  React.useEffect(() => {
    knownIds.current = new Set();
    primed.current = false;
    setNotifications([]);
    setUnreadCount(0);
    setCursor(null);
    if (!token) return;
    void refresh();
    // Push already on in this browser: make sure it points at whoever is signed in now.
    void resyncPush(api).catch(() => undefined);
  }, [token, api, refresh]);

  const handleMessage = React.useCallback(
    (m: RealtimeMessage) => {
      if (m.type === "notification.new" || m.type === "reset") void refresh();
      for (const l of eventListeners.current) {
        try {
          l(m);
        } catch (err) {
          console.warn("paytrol: realtime listener failed", err);
        }
      }
    },
    [refresh],
  );

  const status = useRealtime(target.url, token, handleMessage);

  const onEvent = React.useCallback((listener: (e: RealtimeMessage) => void) => {
    eventListeners.current.add(listener);
    return () => {
      eventListeners.current.delete(listener);
    };
  }, []);

  const onNotification = React.useCallback((listener: (n: PaytrolNotification) => void) => {
    notificationListeners.current.add(listener);
    return () => {
      notificationListeners.current.delete(listener);
    };
  }, []);

  const value = React.useMemo<NotificationsContextValue>(
    () => ({
      status: token ? status : "offline",
      notifications,
      unreadCount,
      loading,
      error,
      hasMore: cursor !== null,
      refresh,
      loadMore,
      markRead,
      onEvent,
      onNotification,
    }),
    [token, status, notifications, unreadCount, loading, error, cursor, refresh, loadMore, markRead, onEvent, onNotification],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The inbox and live channel. Outside the provider it is an empty, inert stand-in. */
export function useNotifications(): NotificationsContextValue {
  return React.useContext(Ctx) ?? FALLBACK;
}

/**
 * Run `handler` for live events whose type starts with one of `prefixes`
 * (e.g. `["trip.", "payment.", "group."]`, or `"reset"` to reload everything).
 * Always called for `reset`, which means "you missed events, reload".
 */
export function useRealtimeEvents(prefixes: string[], handler: (event: RealtimeMessage) => void): void {
  const { onEvent } = useNotifications();
  const ref = React.useRef(handler);
  ref.current = handler;
  const key = prefixes.join("|");
  React.useEffect(() => {
    const list = key ? key.split("|") : [];
    return onEvent((e) => {
      if (e.type === "reset" || list.some((p) => e.type.startsWith(p))) ref.current(e);
    });
  }, [onEvent, key]);
}
