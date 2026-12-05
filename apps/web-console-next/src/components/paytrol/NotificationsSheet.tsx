"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BellOff, BellRing, Car, CheckCheck, Pencil, Trash2, UserPlus, Wallet, X } from "lucide-react";
import type { PaytrolNotification, PaytrolNotificationType } from "@saas/contracts/paytrol";
import { Sheet } from "./Sheet";
import { useNotifications } from "./NotificationsProvider";

const ICONS: Record<PaytrolNotificationType, { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  trip_added: { icon: Car, tone: "bg-emerald-50 text-emerald-700 ptdark:bg-emerald-500/15 ptdark:text-emerald-400" },
  trip_updated: { icon: Pencil, tone: "bg-sky-50 text-sky-700 ptdark:bg-sky-500/15 ptdark:text-sky-300" },
  trip_deleted: { icon: Trash2, tone: "bg-rose-50 text-rose-700 ptdark:bg-rose-500/15 ptdark:text-rose-400" },
  payment_recorded: { icon: Wallet, tone: "bg-emerald-50 text-emerald-700 ptdark:bg-emerald-500/15 ptdark:text-emerald-400" },
  reminder: { icon: BellRing, tone: "bg-amber-50 text-amber-700 ptdark:bg-amber-500/15 ptdark:text-amber-300" },
  member_added: { icon: UserPlus, tone: "bg-violet-50 text-violet-700 ptdark:bg-violet-500/15 ptdark:text-violet-300" },
};

/** "now", "5m", "3h", "2d", else "12 Nov". */
export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

interface NotificationsSheetProps {
  open: boolean;
  onClose: () => void;
}

/** The inbox: newest first, unread ones marked, tap to open where it happened. */
export function NotificationsSheet({ open, onClose }: NotificationsSheetProps) {
  const router = useRouter();
  const { notifications, unreadCount, loading, error, hasMore, refresh, loadMore, markRead } = useNotifications();

  React.useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const openOne = (n: PaytrolNotification) => {
    if (!n.readAt) void markRead([n.id]);
    onClose();
    if (n.url) router.push(n.url);
  };

  const header = (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="pt-display truncate text-lg font-bold text-[var(--pt-ink)]">Notifications</h2>
        <span className="text-xs font-semibold text-[var(--pt-mut)]">
          {unreadCount > 0 ? `${unreadCount} unread` : "You're all caught up"}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void markRead("all")}
            className="pt-btn pt-tint !h-9 !px-3 text-xs"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="pt-rb pt-tint">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const empty = !loading && notifications.length === 0;

  return (
    <Sheet open={open} onClose={onClose} title="Notifications" header={header}>
      {error && notifications.length === 0 && (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700 ptdark:bg-rose-500/15 ptdark:text-rose-300">
          {error}
        </p>
      )}

      {empty && !error && (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--pt-soft)] text-[var(--pt-mut)]">
            <BellOff className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-[var(--pt-ink)]">No notifications yet</p>
          <p className="max-w-[240px] text-xs text-[var(--pt-mut)]">
            You&apos;ll hear here when friends add trips you&apos;re on, pay you, or nudge you to settle up.
          </p>
        </div>
      )}

      {loading && notifications.length === 0 && (
        <div className="space-y-2" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-[var(--pt-soft)]" />
          ))}
        </div>
      )}

      {notifications.length > 0 && (
        <ul className="-mx-2 divide-y divide-[var(--pt-line)]">
          {notifications.map((n, i) => {
            const meta = ICONS[n.type] ?? ICONS.reminder;
            const Icon = meta.icon;
            const unread = !n.readAt;
            return (
              <li key={n.id} style={{ "--i": Math.min(i, 8) } as React.CSSProperties} className="pt-stagger">
                <button
                  type="button"
                  onClick={() => openOne(n)}
                  className={`pt-press flex w-full items-start gap-3 rounded-xl px-2 py-3 text-left ${unread ? "bg-[var(--pt-soft)]" : ""}`}
                  aria-label={`${unread ? "Unread: " : ""}${n.title}. ${n.body}`}
                >
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.tone}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block text-[13px] leading-snug text-[var(--pt-ink)] ${unread ? "font-bold" : "font-medium"}`}
                    >
                      {n.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-[var(--pt-mut)]">{n.body}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
                    <span className="text-[10px] font-semibold tabular-nums text-[var(--pt-faint)]">
                      {relativeTime(n.createdAt)}
                    </span>
                    {unread && <span className="h-2 w-2 rounded-full bg-[var(--pt-p)]" aria-hidden />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadMore()}
          className="pt-press w-full rounded-xl bg-[var(--pt-soft)] py-3 text-xs font-semibold text-[var(--pt-ink)] disabled:opacity-60"
        >
          {loading ? "Loading…" : "Show older"}
        </button>
      )}
    </Sheet>
  );
}
