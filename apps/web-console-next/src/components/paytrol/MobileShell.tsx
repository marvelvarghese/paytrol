"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/session";
import { BottomNav } from "./BottomNav";
import { useNotifications } from "./NotificationsProvider";
import { Toast } from "./Toast";

/**
 * The phone frame: a full-height column with the screen above a static tab bar.
 * Screens built on PageDrawer fill it edge to edge; pass `scroll` for plain
 * scrolling pages (Profile, Setup) to get padding and an inner scroller.
 */
export function MobileShell({ children, scroll = false }: { children: React.ReactNode; scroll?: boolean }) {
  const { token } = useSession();
  const router = useRouter();
  const [ready, setReady] = React.useState(false);
  const { onNotification } = useNotifications();
  const [live, setLive] = React.useState<string | null>(null);
  // A notification arriving while the app is open shows as a toast.
  React.useEffect(() => onNotification((n) => setLive(n.title)), [onNotification]);

  React.useEffect(() => {
    setReady(true);
    if (!token) {
      router.replace("/");
    }
  }, [token, router]);

  const body =
    !ready || !token ? (
      <div className="flex-1 space-y-4 px-5 pt-5" role="status" aria-label="Loading">
        <div className="pt-skel h-10 w-44 rounded-xl" />
        <div className="pt-skel h-[300px] rounded-[24px]" />
        <div className="pt-skel h-40 rounded-[26px]" />
      </div>
    ) : scroll ? (
      <div className="pt-enter flex-1 overflow-y-auto scrollbar-none px-5 pb-6 pt-4">{children}</div>
    ) : (
      children
    );

  return (
    <div className="pt-canvas fixed inset-0 flex justify-center">
      <div className="relative flex h-full w-full max-w-[412px] flex-col overflow-hidden">
        <main className="relative flex flex-1 flex-col overflow-hidden pt-[env(safe-area-inset-top)]">{body}</main>
        <Toast message={live} onDismiss={() => setLive(null)} />
        <BottomNav />
      </div>
    </div>
  );
}
