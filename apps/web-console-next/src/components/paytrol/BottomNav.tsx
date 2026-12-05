"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Camera, User, Users, Wallet, Waypoints } from "lucide-react";
import { cn } from "@/lib/cn";
import { requestCameraStart, requestCapture, useCameraState } from "@/lib/scan-events";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
};

const LEFT: NavItem[] = [
  { href: "/history", label: "Trips", icon: Waypoints },
  { href: "/friends", label: "Friends", icon: Users },
];

const RIGHT: NavItem[] = [
  { href: "/balances", label: "Balances", icon: Wallet },
  { href: "/profile", label: "Profile", icon: User },
];

export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`) || (href === "/friends" && pathname.startsWith("/group"));
  const onHome = isActive("/home");
  const camera = useCameraState();
  const reading = onHome && camera === "reading";

  const renderTab = (item: NavItem) => {
    const active = isActive(item.href);
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={true}
        aria-current={active ? "page" : undefined}
        className={cn(
          "pt-press flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 touch-manipulation",
          active ? "text-[var(--pt-ink)]" : "text-[var(--pt-faint)]",
        )}
      >
        <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.9} />
        <span className="text-[11px] font-semibold">{item.label}</span>
      </Link>
    );
  };

  return (
    <nav className="relative z-30 shrink-0 border-t border-[var(--pt-line)] bg-[var(--pt-nav)] px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl">
      <div className="grid grid-cols-5 items-center">
        {LEFT.map(renderTab)}

        <div className="flex flex-col items-center justify-center py-1">
          <Link
            href="/home"
            aria-label={reading ? "Reading the trip meter" : onHome && camera === "live" ? "Capture the trip meter" : "Capture trip meter"}
            aria-current={onHome ? "page" : undefined}
            onClick={(e) => {
              e.preventDefault();
              if (reading) return;
              if (!onHome) {
                requestCameraStart();
                router.push("/home");
              } else if (camera === "live") {
                requestCapture();
              } else {
                requestCameraStart();
              }
            }}
            className={cn(
              "pt-press flex h-11 w-11 items-center justify-center rounded-[14px] touch-manipulation transition-colors",
              onHome ? "bg-[var(--pt-soft)] text-[var(--pt-ink)] ring-1 ring-[var(--pt-line)]" : "text-[var(--pt-faint)]",
            )}
          >
            {reading ? (
              <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-current/30 border-t-current" />
            ) : (
              <Camera className="h-5 w-5" strokeWidth={onHome ? 2.1 : 1.9} />
            )}
          </Link>
        </div>

        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}
