"use client";

import * as React from "react";
import { Bell } from "lucide-react";
import { useNotifications } from "./NotificationsProvider";
import { NotificationsSheet } from "./NotificationsSheet";

/**
 * 40px bell for a page header: shows the unread count and opens the inbox.
 * No props; reads NotificationsProvider (renders a quiet bell without it).
 */
export function NotificationBell({ className = "" }: { className?: string } = {}) {
  const { unreadCount } = useNotifications();
  const [open, setOpen] = React.useState(false);
  const label = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        aria-haspopup="dialog"
        className={`pt-rb relative ${className}`}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unreadCount > 0 && (
          <span
            aria-hidden
            className="pt-pop absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-[var(--pt-card)] bg-[var(--pt-neg)] px-1 text-[9px] font-bold leading-none tabular-nums text-white"
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>
      <NotificationsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}
