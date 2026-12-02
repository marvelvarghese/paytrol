"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, Fuel, Split, Wallet } from "lucide-react";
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
    <div className="min-h-screen bg-[#f4f6f1] text-slate-900 flex flex-col justify-between px-5 py-10">
      <div className="mx-auto w-full max-w-md flex-1 flex flex-col justify-center">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#166534] text-white shadow-md">
            <Fuel className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Paytrol</h1>
            <p className="text-xs font-medium text-[#166534]">Powered by SplitEco</p>
          </div>
        </div>

        <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-slate-900">
          Snap your dashboard. Split the fuel in one tap.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          Point your phone at the car&rsquo;s instrument cluster. Vision AI extracts trip distance &amp; average mileage,
          calculates exact fuel cost, and posts the finalized split straight to your SplitEco group.
        </p>

        <div className="mt-7 space-y-3">
          <div className="flex items-start gap-3 rounded-2xl bg-white p-3.5 shadow-sm">
            <Camera className="mt-0.5 h-5 w-5 shrink-0 text-[#166534]" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Live camera &amp; Vision AI</p>
              <p className="text-xs text-slate-500">Reads &ldquo;Since start&rdquo; distance and km/L while ignoring total odometer.</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl bg-white p-3.5 shadow-sm">
            <Split className="mt-0.5 h-5 w-5 shrink-0 text-[#166534]" />
            <div>
              <p className="text-sm font-semibold text-slate-900">SplitEco groups &amp; riders</p>
              <p className="text-xs text-slate-500">Uses your existing SplitEco groups and friends — equal or custom % splits.</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl bg-white p-3.5 shadow-sm">
            <Wallet className="mt-0.5 h-5 w-5 shrink-0 text-[#166534]" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Unified balances &amp; 1-tap UPI</p>
              <p className="text-xs text-slate-500">Every fuel split lands in SplitEco so balances stay in one place.</p>
            </div>
          </div>
        </div>

        <div className="mt-8 space-y-3">
          <button
            type="button"
            disabled={signingIn}
            onClick={signInWithSplitEco}
            className="w-full rounded-2xl bg-[#166534] py-4 text-base font-bold text-white shadow-lg shadow-emerald-900/20 active:scale-[0.99] disabled:opacity-70"
          >
            {signingIn ? "Connecting to SplitEco…" : "Continue with SplitEco"}
          </button>
          <p className="text-center text-[11px] text-slate-500">
            Installable mobile PWA · 7-day dashboard photo proof
          </p>
        </div>
      </div>
    </div>
  );
}
