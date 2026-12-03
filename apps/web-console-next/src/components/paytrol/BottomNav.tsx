"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Camera, History, ScanLine, User, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/cn";
import { requestCameraStart, requestCapture, useCameraState } from "@/lib/scan-events";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
};

const LEFT: NavItem[] = [
  { href: "/history", label: "Trips", icon: History },
  { href: "/friends", label: "Groups", icon: Users },
];

const RIGHT: NavItem[] = [
  { href: "/balances", label: "Balances", icon: Wallet },
  { href: "/profile", label: "Profile", icon: User },
];

export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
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
          active ? "text-[#166534] font-semibold" : "text-slate-500 font-medium hover:text-slate-900",
        )}
      >
        <span
          className={cn(
            "flex h-8 w-14 items-center justify-center rounded-full transition-colors",
            active && "bg-[#dcfce7]",
          )}
        >
          <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.7} />
        </span>
        <span>{item.label}</span>
      </Link>
    );
  };

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-xl border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto grid max-w-md grid-cols-5 items-end px-2 pt-1.5">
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
          className="flex flex-col items-center gap-1 pb-1.5 text-[11px] font-semibold text-[#166534] focus:outline-none touch-manipulation"
        >
          <span
            className={cn(
              "-mt-7 flex h-14 w-14 items-center justify-center rounded-full bg-[#166534] text-white",
              "shadow-lg shadow-emerald-900/25 ring-4 ring-white transition-transform active:scale-95 hover:bg-[#14532d]",
              reading && "opacity-75",
            )}
          >
            {reading ? (
              <span
                aria-hidden="true"
                className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-white/35 border-t-white"
              />
            ) : shutter ? (
              <Camera className="h-6 w-6" strokeWidth={2} />
            ) : (
              <ScanLine className="h-6 w-6" strokeWidth={2} />
            )}
          </span>
          <span>{reading ? "Reading" : shutter ? "Capture" : "Scan"}</span>
        </Link>

        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}
