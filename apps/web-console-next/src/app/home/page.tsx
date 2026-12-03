"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Car, ChevronRight, Plus, Route } from "lucide-react";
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
  const [presetGroupId, setPresetGroupId] = React.useState<string | null>(null);

  // /home?group=<id> (from a group's "New trip") opens the sheet with that crew ticked.
  React.useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("group");
    if (!id) return;
    setPresetGroupId(id);
    setExtraction(null);
    setPreviewUrl(null);
    setSheetOpen(true);
    window.history.replaceState(null, "", "/home");
  }, []);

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

  const activeVehicle = React.useMemo(
    () => vehicles.find((v) => v.isDefault) ?? vehicles[0] ?? null,
    [vehicles],
  );

  const pickVehicle = React.useCallback(
    async (v: PaytrolVehicle) => {
      if (v.isDefault) return;
      const next = vehicles.map((x) => ({ ...x, isDefault: x.id === v.id }));
      setVehicles(next);
      writePaytrolCache(token, "vehicles", next);
      try {
        await api.updateVehicle(v.id, { isDefault: true });
      } catch {
        setToast("Couldn't switch vehicle");
        void loadData();
      }
    },
    [api, token, vehicles, loadData],
  );

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="flex items-center justify-between pt-2">
          <span className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24">
              <path d="M12 2C8 7 5.5 10.5 5.5 14a6.5 6.5 0 0 0 13 0C18.5 10.5 16 7 12 2z" fill="currentColor" />
            </svg>
            Paytrol
          </span>
          <span className="flex items-center gap-2.5">
            <Link href="/balances" aria-label="Balances" className="pt-rb">
              <Bell className="h-5 w-5" strokeWidth={1.8} />
            </Link>
            <Link href="/profile" aria-label="Profile" className="rounded-full shadow-[0_2px_10px_var(--pt-shadow)]">
              <Avatar name={profile?.displayName ?? "You"} seed={profile?.userId ?? "me"} src={profile?.photoUrl ?? null} size="lg" />
            </Link>
          </span>
        </header>

        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-[26px] font-medium tracking-[-0.03em]">
            Hey, {(profile?.displayName ?? "").split(" ")[0] || "there"}
          </h1>
          {activeVehicle ? (
            <span className="text-[13px] text-[var(--pt-mut)] tabular-nums">
              {formatMoney(activeVehicle.defaultPrice, currency)}/{activeVehicle.fuelType === "electric" ? "kWh" : "L"} ·{" "}
              {activeVehicle.defaultMileage} {activeVehicle.fuelType === "electric" ? "km/kWh" : "km/L"}
            </span>
          ) : profile && profile.lastFuelPrice > 0 ? (
            <span className="text-[13px] text-[var(--pt-mut)] tabular-nums">{formatMoney(profile.lastFuelPrice, currency)}/L</span>
          ) : null}
        </div>

        <div role="radiogroup" aria-label="Vehicle" className="-mx-[22px] flex gap-2 overflow-x-auto px-[22px] pb-1 scrollbar-none">
          {vehicles.map((v) => {
            const on = v.id === activeVehicle?.id;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => void pickVehicle(v)}
                className={
                  on
                    ? "pt-pill pt-blk h-9 px-3.5 text-sm"
                    : "pt-pill h-9 px-3.5 text-sm bg-[var(--pt-glass)] border border-[var(--pt-glass-line)] shadow-none"
                }
              >
                <Car className="h-4 w-4" />
                {v.name}
              </button>
            );
          })}
          <Link
            href="/profile#vehicles"
            aria-label="Add vehicle"
            className="pt-rb h-9 w-9 bg-[var(--pt-glass)] border border-[var(--pt-glass-line)] shadow-none"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
          </Link>
        </div>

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

        <section className="pt-sheet -mx-[22px] px-[22px] pb-4 pt-2">
          <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
          <div className="flex items-center justify-between pt-3 pb-1">
            <span className="w-9" />
            <h2 className="text-lg font-medium">Recent trips</h2>
            <Link href="/history" aria-label="All trips" className="pt-rb h-9 w-9 bg-[var(--pt-soft)] shadow-none">
              <ChevronRight className="h-[18px] w-[18px]" />
            </Link>
          </div>

          {trips.length === 0 ? (
            <p className="py-6 text-center text-sm text-[var(--pt-mut)]">No trips yet</p>
          ) : (
            <div>
              {trips.slice(0, 3).map((trip) => {
                const mine = trip.creatorSub === profile?.splitecoSub;
                return (
                  <Link key={trip.id} href="/history" className="flex items-center gap-3 py-2.5">
                    <span className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--pt-soft)]">
                      {trip.participants.length > 1 ? (
                        <span className="flex -space-x-2">
                          {trip.participants.slice(0, 3).map((p) => (
                            <Avatar key={p.sub} name={p.displayName} seed={p.sub} size="xs" className="ring-2 ring-[var(--pt-card)]" />
                          ))}
                        </span>
                      ) : (
                        <Route className="h-5 w-5" strokeWidth={1.8} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold">{trip.name || `${trip.distanceKm} km drive`}</span>
                      <span className="block truncate text-xs text-[var(--pt-mut)]">
                        {trip.distanceKm} km · {trip.participants.map((p) => p.displayName.split(" ")[0]).join(", ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-base font-semibold tabular-nums">{formatMoney(trip.totalCost, currency)}</span>
                      <span className={`block text-xs font-semibold ${mine ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>
                        {mine ? "You paid" : "Your share"}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <TripSheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setPresetGroupId(null);
        }}
        presetGroupId={presetGroupId}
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
