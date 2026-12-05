"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, Car, Check, ChevronDown, ListFilter, Plus, Search, Zap } from "lucide-react";
import type {
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  PaytrolVehicle,
} from "@saas/contracts/paytrol";
import { HomeScanner } from "@/components/paytrol/HomeScanner";
import { NotificationBell } from "@/components/paytrol/NotificationBell";
import { Sheet } from "@/components/paytrol/Sheet";
import { displayNameOf, greeting } from "@/lib/paytrol-people";
import { SkeletonRows } from "@/components/paytrol/Skeleton";
import { useRealtimeEvents } from "@/components/paytrol/NotificationsProvider";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { money } from "@/components/paytrol/Money";
import { PageDrawer, usePageDrawer } from "@/components/paytrol/PageDrawer";
import { Toast } from "@/components/paytrol/Toast";
import { TripDetailSheet } from "@/components/paytrol/TripDetailSheet";
import { TripListRow } from "@/components/paytrol/TripListRow";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { requestCameraStart } from "@/lib/scan-events";
import { createPaytrolApi, PaytrolApiError } from "@/lib/paytrol-api";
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
  const [loaded, setLoaded] = React.useState(() => readPaytrolCache(token, "trips") !== null);

  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [extraction, setExtraction] = React.useState<PaytrolExtractionResult | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [presetGroupId, setPresetGroupId] = React.useState<string | null>(null);
  const [templateTrip, setTemplateTrip] = React.useState<PaytrolTrip | null>(null);
  const [editingTrip, setEditingTrip] = React.useState<PaytrolTrip | null>(null);
  const [detailTrip, setDetailTrip] = React.useState<PaytrolTrip | null>(null);
  const [flashId, setFlashId] = React.useState<string | null>(null);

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
      setLoaded(true);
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
        return;
      }
      // Offline or a server hiccup: stop the skeleton and say so.
      setLoaded(true);
      setToast("Couldn't load your trips. Check your connection.");
    }
  }, [api, token, router, setToken]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);
  useRealtimeEvents(["trip.", "payment.", "group."], () => void loadData());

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

  const mySub = profile?.splitecoSub ?? null;
  const [vehicleSheet, setVehicleSheet] = React.useState(false);
  const fullName = displayNameOf(profile);
  const initial = (profile?.displayName ?? "Y").trim().charAt(0).toUpperCase() || "Y";
  const isEv = activeVehicle?.fuelType === "electric";
  const lastKm = trips[0]?.distanceKm ?? null;
  const priceLine = activeVehicle
    ? `${money(activeVehicle.defaultPrice, currency)}/${isEv ? "kWh" : "L"} · ${activeVehicle.defaultMileage} ${isEv ? "km/kWh" : "km/L"}`
    : profile && profile.lastFuelPrice > 0
      ? `${money(profile.lastFuelPrice, currency)}/L`
      : null;

  const openNew = (opts: { template?: PaytrolTrip | null } = {}) => {
    setExtraction(null);
    setPreviewUrl(null);
    setEditingTrip(null);
    setTemplateTrip(opts.template ?? null);
    setSheetOpen(true);
  };

  const removeTrip = async (trip: PaytrolTrip) => {
    setDetailTrip(null);
    const prev = trips;
    const next = trips.filter((t) => t.id !== trip.id);
    setTrips(next);
    writePaytrolCache(token, "trips", next);
    try {
      await api.deleteTrip(trip.id);
      setToast("Trip removed");
    } catch {
      setTrips(prev);
      writePaytrolCache(token, "trips", prev);
      setToast("Couldn't remove trip");
    }
  };

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <PageDrawer
        resting={
          <>
            <Link href="/profile" aria-label="Profile" className="pt-press flex min-w-0 items-center gap-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--pt-chip)] text-sm font-bold text-white">
                {initial}
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-medium leading-tight text-[var(--pt-mut)]">{greeting()}</span>
                {profile ? (
                  <span className="pt-display block truncate text-[16px] font-bold leading-tight text-[var(--pt-ink)]">{fullName}</span>
                ) : (
                  <span className="pt-skel mt-1 block h-4 w-28 rounded-md" aria-label="Loading name" />
                )}
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setVehicleSheet(true)}
                aria-label={`Vehicle: ${activeVehicle?.name ?? "none"}. Change vehicle`}
                className="pt-press flex h-10 max-w-[108px] items-center gap-1 rounded-xl border border-[var(--pt-raise-line)] bg-[var(--pt-raise)] pl-2.5 pr-2 text-xs font-semibold text-[var(--pt-ink)] shadow-sm"
              >
                {isEv ? <Zap className="h-3.5 w-3.5 shrink-0" /> : <Car className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{activeVehicle?.name ?? "Vehicle"}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--pt-faint)]" />
              </button>
              <NotificationBell />
            </div>
          </>
        }
        expandedBar={<HomeExpandedBar label={`${activeVehicle?.name ?? "Trips"}${lastKm != null ? ` · ${lastKm.toFixed(1)} km` : ""}`} onTrip={() => openNew()} />}
        hero={
          <div className="px-5 pt-1">
            <HomeScanner
              paused={sheetOpen}
              caption={priceLine}
              onExtracted={(res, localUrl) => {
                setEditingTrip(null);
                setTemplateTrip(null);
                setExtraction(res);
                setPreviewUrl(localUrl);
                setSheetOpen(true);
              }}
              onManualEntry={() => openNew()}
            />
          </div>
        }
        handle={
          <div className="flex items-center justify-between">
            <Link href="/history" aria-label="Filter trips" className="pt-rb pt-tint">
              <ListFilter className="h-4 w-4" />
            </Link>
            <div className="text-center">
              <h2 className="pt-display text-[15px] font-bold text-[var(--pt-ink)]">Recent trips</h2>
              <p className="text-[10px] text-[var(--pt-faint)]">Swipe left to repeat split</p>
            </div>
            <Link href="/history" aria-label="Search trips" className="pt-rb pt-tint">
              <Search className="h-4 w-4" />
            </Link>
          </div>
        }
      >
        {!loaded ? (
          <SkeletonRows rows={4} label="Loading trips" />
        ) : trips.length === 0 ? (
          <div className="pt-pop py-10 text-center">
            <p className="pt-display font-bold text-[var(--pt-ink)]">No trips yet</p>
            <p className="mt-1 text-xs text-[var(--pt-mut)]">Point the camera at your trip meter to log one.</p>
          </div>
        ) : (
          trips.map((trip, i) => (
            <TripListRow
              key={trip.id}
              trip={trip}
              mySub={mySub}
              currency={currency}
              index={i}
              flash={trip.id === flashId}
              onOpen={() => setDetailTrip(trip)}
              onRepeat={() => openNew({ template: trip })}
            />
          ))
        )}
      </PageDrawer>

      <Sheet open={vehicleSheet} onClose={() => setVehicleSheet(false)} title="Vehicle">
        <div role="radiogroup" aria-label="Vehicle" className="space-y-2">
          {vehicles.map((v) => {
            const on = v.id === activeVehicle?.id;
            const ev = v.fuelType === "electric";
            const Icon = ev ? Zap : Car;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setVehicleSheet(false);
                  if (!on) void pickVehicle(v);
                }}
                className={`pt-press flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left ${
                  on ? "border-[var(--pt-ink)] bg-[var(--pt-soft)]" : "border-[var(--pt-line)] bg-[var(--pt-card)]"
                }`}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--pt-soft)] text-[var(--pt-ink)]">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-[var(--pt-ink)]">{v.name}</span>
                  <span className="block text-xs tabular-nums text-[var(--pt-mut)]">
                    {money(v.defaultPrice, currency)}/{ev ? "kWh" : "L"} · {v.defaultMileage} {ev ? "km/kWh" : "km/L"}
                  </span>
                </span>
                {on && <Check className="h-4 w-4 text-[var(--pt-ink)]" />}
              </button>
            );
          })}
          <Link href="/profile" onClick={() => setVehicleSheet(false)} className="pt-btn pt-tint h-12 w-full text-sm">
            <Plus className="h-4 w-4" /> Add or edit vehicles
          </Link>
        </div>
      </Sheet>

      <TripDetailSheet
        trip={detailTrip}
        open={detailTrip !== null}
        onClose={() => setDetailTrip(null)}
        mySub={mySub}
        currency={currency}
        onEdit={(t) => {
          setDetailTrip(null);
          setExtraction(null);
          setPreviewUrl(null);
          setTemplateTrip(null);
          setEditingTrip(t);
          setSheetOpen(true);
        }}
        onRepeat={(t) => {
          setDetailTrip(null);
          openNew({ template: t });
        }}
        onDelete={(t) => void removeTrip(t)}
      />

      <TripSheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setPresetGroupId(null);
          setTemplateTrip(null);
          setEditingTrip(null);
        }}
        presetGroupId={presetGroupId}
        templateTrip={templateTrip}
        editingTrip={editingTrip}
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
          setFlashId(saved.id);
          window.setTimeout(() => setFlashId((id) => (id === saved.id ? null : id)), 900);
          setToast(`Saved "${saved.name || "Trip"}" · ${money(saved.totalCost, currency)}`);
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

/** Compact bar shown once Recent trips covers the screen. */
function HomeExpandedBar({ label, onTrip }: { label: string; onTrip: () => void }) {
  const { setExpanded } = usePageDrawer();
  return (
    <>
      <button type="button" onClick={() => setExpanded(false)} className="pt-press flex min-w-0 items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3 py-2">
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--pt-ink)]" />
        <span className="truncate text-xs font-bold tabular-nums text-[var(--pt-ink)]">{label}</span>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setExpanded(false);
            requestCameraStart();
          }}
          className="pt-press flex items-center gap-1.5 rounded-xl bg-[var(--pt-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--pt-ink)]"
        >
          <Camera className="h-3.5 w-3.5" /> Scan
        </button>
        <button type="button" onClick={onTrip} className="pt-press pt-primary flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold">
          <Plus className="h-3.5 w-3.5" /> Trip
        </button>
      </div>
    </>
  );
}
