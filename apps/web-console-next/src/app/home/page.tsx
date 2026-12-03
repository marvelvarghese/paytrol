"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Fuel, Route, Sparkles } from "lucide-react";
import type {
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  PaytrolVehicle,
} from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { HomeScanner } from "@/components/paytrol/HomeScanner";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { createPaytrolApi, formatMoney, PaytrolApiError } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

export default function HomePage() {
  const { target, token, setToken } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => readPaytrolCache(token, "profile"));
  const [vehicles, setVehicles] = React.useState<PaytrolVehicle[]>(() => readPaytrolCache(token, "vehicles") ?? []);
  const [allGroups, setAllGroups] = React.useState<PaytrolGroup[]>(() => cachedGroups?.groups ?? []);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>(() => {
    if (!cachedGroups) return [];
    const set = new Set(cachedGroups.trackedIds);
    return cachedGroups.groups.filter((g) => set.has(g.id));
  });
  const [trips, setTrips] = React.useState<PaytrolTrip[]>(() => readPaytrolCache(token, "trips") ?? []);

  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [extraction, setExtraction] = React.useState<PaytrolExtractionResult | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const loadData = React.useCallback(async () => {
    if (!token) return;
    try {
      const [p, gRes, t, v] = await Promise.all([
        api.getProfile(),
        api.listAllGroups().catch(() => ({ groups: [] as PaytrolGroup[], trackedIds: [] as string[] })),
        api.listTrips().catch(() => [] as PaytrolTrip[]),
        api.listVehicles().catch(() => [] as PaytrolVehicle[]),
      ]);
      const trackedSet = new Set(gRes.trackedIds);
      setProfile(p);
      setVehicles(v);
      setAllGroups(gRes.groups);
      setGroups(gRes.groups.filter((g) => trackedSet.has(g.id)));
      setTrips(t);
      writePaytrolCache(token, "profile", p);
      writePaytrolCache(token, "allGroups", gRes);
      writePaytrolCache(token, "trips", t);
      writePaytrolCache(token, "vehicles", v);
      if (p.lastFuelPrice <= 0) {
        router.replace("/setup");
      }
      // Warm Balances cache in background so switching to Balances tab is instant
      api
        .getBalances()
        .then((b) => writePaytrolCache(token, "balances", b))
        .catch(() => {});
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

  const stats = React.useMemo(() => {
    const totalCost = trips.reduce((acc, t) => acc + t.totalCost, 0);
    const totalKm = trips.reduce((acc, t) => acc + t.distanceKm, 0);
    return { totalCost, totalKm };
  }, [trips]);

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-5">
        <header className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#166534] text-white shadow-sm shadow-emerald-900/20">
              <Fuel className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900 leading-tight">Paytrol</h1>
              <p className="text-[11px] font-medium text-slate-500">
                {profile ? `${profile.displayName} · ${profile.defaultFuelType.toUpperCase()}` : "SplitEco fuel splitter"}
              </p>
            </div>
          </div>
          {profile && profile.lastFuelPrice > 0 && (
            <Link
              href="/profile"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-bold text-[#166534] shadow-xs transition active:scale-95 tabular-nums"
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

        {trips.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-xs">
              <p className="text-[11px] font-medium text-slate-500">Total fuel split</p>
              <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">
                {formatMoney(stats.totalCost, currency)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-xs">
              <p className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Route className="h-3 w-3 text-[#166534]" /> Distance logged
              </p>
              <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">
                {stats.totalKm.toFixed(1)} km
              </p>
            </div>
          </div>
        )}

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Recent fuel splits</h2>
            <Link href="/history" className="inline-flex items-center text-xs font-semibold text-[#166534]">
              All trips <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {trips.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 text-center shadow-xs">
              <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-[#166534]">
                <Sparkles className="h-5 w-5" />
              </div>
              <p className="text-sm font-bold text-slate-800">Ready for your first trip</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Capture your trip meter above or enter manually — Paytrol splits and syncs straight to SplitEco.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {trips.slice(0, 3).map((trip) => (
                <Link
                  key={trip.id}
                  href="/history"
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs transition active:scale-[0.99] hover:border-slate-300"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-bold text-slate-900">
                        {trip.name || `${trip.distanceKm} km drive`}
                      </p>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                        {trip.splitecoGroupName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex -space-x-1.5">
                        {trip.participants.slice(0, 4).map((p) => (
                          <Avatar key={p.sub} name={p.displayName} seed={p.sub} size="xs" className="ring-2 ring-white" />
                        ))}
                      </div>
                      <p className="truncate text-[11px] text-slate-500 tabular-nums">
                        {trip.distanceKm} km · {trip.fuelUsedLiters} L
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-extrabold text-[#166534] tabular-nums">
                      {formatMoney(trip.totalCost, currency)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-400">Synced</p>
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
        allGroups={allGroups}
        vehicles={vehicles}
        trips={trips}
        onGroupsChanged={() => void loadData()}
        onSaved={(saved) => {
          setTrips((prev) => {
            const next = [saved, ...prev.filter((t) => t.id !== saved.id)];
            writePaytrolCache(token, "trips", next);
            return next;
          });
          setToast(`Split ${formatMoney(saved.totalCost, currency)} · ${saved.splitecoGroupName}`);
          api
            .getBalances()
            .then((b) => writePaytrolCache(token, "balances", b))
            .catch(() => {});
        }}
        extraction={extraction}
        localPreviewUrl={previewUrl}
      />
    </MobileShell>
  );
}
