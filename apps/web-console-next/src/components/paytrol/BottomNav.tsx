"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Camera, Route, User, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/cn";
import { requestCameraStart, requestCapture, useCameraState } from "@/lib/scan-events";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
};

const LEFT: NavItem[] = [
  { href: "/history", label: "Trips", icon: Route },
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
  const shutter = onHome && (camera === "live" || camera === "reading");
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
          "flex flex-col items-center justify-center gap-1 py-1.5 text-[11px] transition-colors touch-manipulation",
          active ? "text-[var(--pt-ink)] font-bold" : "text-[var(--pt-mut)] font-medium",
        )}
      >
        <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.3 : 1.7} />
        <span>{item.label}</span>
      </Link>
    );
  };

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-[var(--pt-card)] border-t border-[var(--pt-line)] pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto grid max-w-md grid-cols-5 items-end px-2 pt-2">
        {LEFT.map(renderTab)}

        <Link
          href="/home"
          aria-label={shutter ? "Capture the trip meter" : "Scan dashboard"}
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
          className="flex flex-col items-center gap-1 pb-1.5 text-[11px] font-bold text-[var(--pt-ink)] focus:outline-none touch-manipulation"
        >
          <span
            className={cn(
              "flex items-center justify-center rounded-full bg-[var(--pt-p)] text-[var(--pt-onp)] shadow-[0_8px_20px_var(--pt-shadow)] transition-all active:scale-95",
              shutter ? "-mt-8 h-[60px] w-[60px] ring-4 ring-[var(--pt-card)]" : "-mt-5 h-[52px] w-[52px]",
              reading && "opacity-75",
            )}
          >
            {reading ? (
              <span
                aria-hidden="true"
                className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-current/35 border-t-current"
              />
            ) : shutter ? (
              <span aria-hidden="true" className="h-[26px] w-[26px] rounded-full border-[2.5px] border-current" />
            ) : (
              <Camera className="h-6 w-6" strokeWidth={2} />
            )}
          </span>
          <span>{reading ? "Reading" : shutter ? "Capture" : "Scan"}</span>
        </Link>

        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}
