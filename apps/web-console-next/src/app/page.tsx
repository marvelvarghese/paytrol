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
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(22,101,52,0.12),_#f4f6f1_55%)] text-slate-900 flex flex-col justify-between px-5 py-10">
      <div className="mx-auto w-full max-w-md flex-1 flex flex-col justify-center">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#166534] text-white shadow-lg shadow-emerald-950/20">
            <Fuel className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Paytrol</h1>
            <p className="text-xs font-semibold text-[#166534]">Powered by SplitEco</p>
          </div>
        </div>

        <h2 className="text-[32px] font-extrabold leading-[1.15] tracking-tight text-slate-900">
          Snap your dashboard. Split fuel in one tap.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          Point your camera at the instrument cluster. Vision AI detects &ldquo;From start&rdquo;, Trip A/B, ODO &amp;
          average mileage, and posts the finalized split straight to SplitEco.
        </p>

        <div className="mt-7 space-y-2.5">
          <div className="flex items-start gap-3.5 rounded-2xl border border-slate-200/80 bg-white/95 p-3.5 shadow-xs">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#166534]">
              <Camera className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900">Multi-reading Vision AI</p>
              <p className="text-xs text-slate-500">
                Selects &ldquo;From start&rdquo; by default with 1-tap switching to Trip A/B or ODO.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5 rounded-2xl border border-slate-200/80 bg-white/95 p-3.5 shadow-xs">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#166534]">
              <Split className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900">Smart groups &amp; custom km splits</p>
              <p className="text-xs text-slate-500">
                Auto-matches your smallest SplitEco group (or splits directly) by equal, %, or per-person km.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3.5 rounded-2xl border border-slate-200/80 bg-white/95 p-3.5 shadow-xs">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#166534]">
              <Wallet className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900">Unified balances &amp; 1-tap UPI</p>
              <p className="text-xs text-slate-500">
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
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#166534] py-4 text-base font-bold text-white shadow-lg shadow-emerald-900/20 transition active:scale-[0.99] hover:bg-[#15803d] disabled:opacity-70"
          >
            {signingIn ? "Connecting to SplitEco…" : "Continue with SplitEco"}
            {!signingIn && <ArrowRight className="h-4.5 w-4.5" />}
          </button>
          <p className="text-center text-[11px] font-medium text-slate-500">
            Installable mobile PWA · 7-day dashboard photo proof
          </p>
        </div>
      </div>
    </div>
  );
}
