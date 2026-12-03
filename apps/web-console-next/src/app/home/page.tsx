"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Fuel } from "lucide-react";
import type { PaytrolExtractionResult, PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { HomeScanner } from "@/components/paytrol/HomeScanner";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { createPaytrolApi, formatMoney, PaytrolApiError } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

export default function HomePage() {
  const { target, token, setToken } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [profile, setProfile] = React.useState<PaytrolProfile | null>(null);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>([]);
  const [trips, setTrips] = React.useState<PaytrolTrip[]>([]);

  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [extraction, setExtraction] = React.useState<PaytrolExtractionResult | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);

  const loadData = React.useCallback(async () => {
    if (!token) return;
    try {
      const [p, g, t] = await Promise.all([
        api.getProfile(),
        api.listGroups().catch(() => [] as PaytrolGroup[]),
        api.listTrips().catch(() => [] as PaytrolTrip[]),
      ]);
      setProfile(p);
      setGroups(g);
      setTrips(t);
      if (p.lastFuelPrice <= 0) {
        router.replace("/setup");
      }
    } catch (err) {
      if (err instanceof PaytrolApiError && err.status === 401) {
        setToken(null);
        router.replace("/");
      }
    }
  }, [api, token, router, setToken]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const currency = profile?.currency || "INR";

  return (
    <MobileShell>
      <div className="space-y-5">
        <header className="flex items-center justify-between pt-1">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Paytrol</h1>
            <p className="text-xs text-slate-500">
              {profile ? `${profile.displayName} · ${profile.defaultFuelType.toUpperCase()}` : "SplitEco fuel splitter"}
            </p>
          </div>
          {profile && profile.lastFuelPrice > 0 && (
            <Link
              href="/profile"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#166534] shadow-sm border border-slate-200"
            >
              <Fuel className="h-3.5 w-3.5" />
              {formatMoney(profile.lastFuelPrice, currency)}/L
            </Link>
          )}
        </header>

        <HomeScanner
          paused={sheetOpen}
          onExtracted={(res, localUrl) => {
            setExtraction(res);
            setPreviewUrl(localUrl);
            setSheetOpen(true);
          }}
          onManualEntry={() => {
            setExtraction(null);
            setPreviewUrl(null);
            setSheetOpen(true);
          }}
        />

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Recent fuel splits</h2>
            <Link href="/history" className="inline-flex items-center text-xs font-semibold text-[#166534]">
              All trips <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {trips.length === 0 ? (
            <div className="rounded-2xl bg-white p-5 text-center shadow-sm border border-slate-200/70">
              <p className="text-sm font-semibold text-slate-800">No trips logged yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Snap your instrument cluster above or tap Enter manually to split your first drive to SplitEco.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {trips.slice(0, 3).map((trip) => (
                <Link
                  key={trip.id}
                  href="/history"
                  className="flex items-center justify-between rounded-2xl bg-white p-3.5 shadow-sm border border-slate-200/70 active:scale-[0.99]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {trip.name || `${trip.distanceKm} km drive`}
                    </p>
                    <p className="text-xs text-slate-500">
                      {trip.splitecoGroupName} · {trip.participants.length} riders · {trip.fuelUsedLiters} L
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-extrabold text-[#166534]">{formatMoney(trip.totalCost, currency)}</p>
                    <p className="text-[11px] text-slate-400">Synced</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      <TripSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        profile={profile}
        groups={groups}
        trips={trips}
        onGroupsChanged={() => void loadData()}
        onSaved={(saved) => setTrips((prev) => [saved, ...prev.filter((t) => t.id !== saved.id)])}
        extraction={extraction}
        localPreviewUrl={previewUrl}
      />
    </MobileShell>
  );
}
