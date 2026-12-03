"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Camera, Fuel, Split, Wallet } from "lucide-react";
import { useSession } from "@/lib/session";

export default function LandingPage() {
  const { token, target } = useSession();
  const router = useRouter();
  const [signingIn, setSigningIn] = React.useState(false);

  React.useEffect(() => {
    if (token) {
      router.replace("/home");
    }
  }, [token, router]);

  const signInWithSplitEco = () => {
    setSigningIn(true);
    const returnTo = `${window.location.origin}/auth/callback`;
    const startUrl = `${target.url.replace(/\/+$/, "")}/v1/auth/oauth/spliteco/start?return_to=${encodeURIComponent(returnTo)}`;
    window.location.href = startUrl;
  };

  return (
    <div className="min-h-screen pt-sky text-[var(--pt-ink)] flex flex-col justify-between px-5 py-10">
      <div className="mx-auto w-full max-w-md flex-1 flex flex-col justify-center">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--pt-p)] text-[var(--pt-onp)]">
            <Fuel className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[var(--pt-ink)]">Paytrol</h1>
            <p className="text-xs font-medium text-[var(--pt-mut)]">Powered by SplitEco</p>
          </div>
        </div>

        <h2 className="text-[32px] font-light leading-[1.15] tracking-tight">
          Snap your dashboard. Split fuel in one tap.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-[var(--pt-mut)]">
          Point your camera at the instrument cluster. Vision AI detects &ldquo;From start&rdquo;, Trip A/B, ODO &amp;
          average mileage, and posts the finalized split straight to SplitEco.
        </p>

        <div className="mt-7 space-y-2.5">
          <div className="flex items-start gap-3.5 pt-glass p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--pt-card)] text-[var(--pt-ink)]">
              <Camera className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-[var(--pt-ink)]">Multi-reading Vision AI</p>
              <p className="text-xs text-[var(--pt-mut)]">
                Selects &ldquo;From start&rdquo; by default with 1-tap switching to Trip A/B or ODO.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5 pt-glass p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--pt-card)] text-[var(--pt-ink)]">
              <Split className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-[var(--pt-ink)]">Smart groups &amp; custom km splits</p>
              <p className="text-xs text-[var(--pt-mut)]">
                Auto-matches your smallest SplitEco group (or splits directly) by equal, %, or per-person km.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5 pt-glass p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--pt-card)] text-[var(--pt-ink)]">
              <Wallet className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-[var(--pt-ink)]">Unified balances &amp; 1-tap UPI</p>
              <p className="text-xs text-[var(--pt-mut)]">
                Every fuel split lands in SplitEco so your group balances stay in one place.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-8 space-y-3">
          <button
            type="button"
            disabled={signingIn}
            onClick={signInWithSplitEco}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--pt-p)] py-4 text-base font-semibold text-[var(--pt-onp)] transition active:scale-[0.99] disabled:opacity-70"
          >
            {signingIn ? "Connecting to SplitEco…" : "Continue with SplitEco"}
            {!signingIn && <ArrowRight className="h-4.5 w-4.5" />}
          </button>
          <p className="text-center text-[11px] font-medium text-[var(--pt-mut)]">
            Installable mobile PWA · 7-day dashboard photo proof
          </p>
        </div>
      </div>
    </div>
  );
}
