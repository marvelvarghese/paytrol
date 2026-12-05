"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { User, Users, Wallet, Waypoints } from "lucide-react";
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

  const label = reading ? "Reading…" : onHome ? (camera === "live" ? "Capture" : "Camera") : "Scan";

  return (
    <nav className="relative z-30 shrink-0 bg-[var(--pt-nav)] px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl">
      {/* The bar's top edge, with a soft hill in the middle that holds the camera. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-[21px] flex h-[22px] items-end">
        <div className="h-px flex-1 bg-[var(--pt-line)]" />
        <svg width="112" height="22" viewBox="0 0 112 22" className="block shrink-0">
          <path d="M0 21.5 C26 21.5 32 4 56 4 C80 4 86 21.5 112 21.5 V22 H0 Z" fill="var(--pt-nav)" />
          <path d="M0 21.5 C26 21.5 32 4 56 4 C80 4 86 21.5 112 21.5" fill="none" stroke="var(--pt-line)" strokeWidth="1" />
        </svg>
        <div className="h-px flex-1 bg-[var(--pt-line)]" />
      </div>

      <div className="grid grid-cols-5 items-start">
        {LEFT.map(renderTab)}

        <Link
          href="/home"
          aria-label={reading ? "Reading the trip meter" : onHome && camera === "live" ? "Capture the trip meter" : "Scan the trip meter"}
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
            "pt-press -mt-5 flex flex-col items-center gap-1.5 touch-manipulation",
            onHome ? "text-[var(--pt-ink)]" : "text-[var(--pt-faint)]",
          )}
        >
          <span
            className={cn(
              "relative flex h-11 w-11 items-center justify-center rounded-full transition-colors",
              onHome && camera === "live" && !reading && "bg-[var(--pt-soft)]",
            )}
          >
            {reading ? (
              <span className="absolute inset-[2px] animate-spin rounded-full border-[1.5px] border-[var(--pt-line)] border-t-[var(--pt-ink)]" />
            ) : null}
            <ThinCamera />
          </span>
          <span className="text-[11px] font-semibold">{label}</span>
        </Link>

        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}

/** A fine-line camera: body, lens and a tiny flash dot. Quieter than the stock icon. */
function ThinCamera() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="7" width="18" height="13" rx="3.5" />
      <path d="M8.5 7l1.1-2a1 1 0 0 1 .9-.5h2.9a1 1 0 0 1 .9.5L15.5 7" />
      <circle cx="12" cy="13.5" r="3.5" />
      <circle cx="17.6" cy="10.2" r=".5" fill="currentColor" />
    </svg>
  );
}
