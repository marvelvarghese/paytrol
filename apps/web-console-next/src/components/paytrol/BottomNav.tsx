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
    <nav className="relative z-30 shrink-0 border-t border-slate-200/70 bg-[var(--pt-nav)] px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl ptdark:border-white/10">
      <div className="grid grid-cols-5 items-center">
        {LEFT.map(renderTab)}

        <div className="-mt-4 flex flex-col items-center justify-center">
          <Link
            href="/home"
            aria-label={onHome && camera === "live" ? "Capture the trip meter" : "Capture trip meter"}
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
            className="pt-press flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--pt-ink)] bg-[var(--pt-card)] text-[var(--pt-ink)] shadow-lg shadow-slate-900/10 ring-4 ring-[var(--pt-card)] touch-manipulation ptdark:border-white/85 ptdark:bg-[#161D26] ptdark:ring-[#0F1419]"
          >
            {reading ? (
              <span aria-hidden="true" className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-current/30 border-t-current" />
            ) : (
              <Camera className="h-6 w-6" strokeWidth={2} />
            )}
          </Link>
          <span
            aria-hidden="true"
            className={cn("mt-0.5 text-[10px] font-bold text-[var(--pt-ink)] transition-opacity duration-200", onHome ? "opacity-100" : "opacity-0")}
          >
            {reading ? "Reading" : "Capture"}
          </span>
        </div>

        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}
