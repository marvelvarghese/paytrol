"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Edit2, Image as ImageIcon, Search, Trash2 } from "lucide-react";
import type { PaytrolGroup, PaytrolProfile, PaytrolTrip, PaytrolVehicle } from "@saas/contracts/paytrol";
import { AuthPhoto } from "@/components/paytrol/AuthPhoto";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

function formatRelativeDate(tripDate: string | null, createdAt: string): string {
  const raw = tripDate || createdAt;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? (() => {
        const [y, m, day] = raw.split("-").map(Number);
        return new Date(y ?? 2026, (m ?? 1) - 1, day ?? 1, 12);
      })()
    : new Date(raw);
  if (!Number.isFinite(d.getTime())) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfD = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfD) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export default function HistoryPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedTrips = React.useMemo(() => readPaytrolCache(token, "trips"), [token]);
  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => readPaytrolCache(token, "profile"));
  const [vehicles, setVehicles] = React.useState<PaytrolVehicle[]>(() => readPaytrolCache(token, "vehicles") ?? []);
  const [allGroups, setAllGroups] = React.useState<PaytrolGroup[]>(() => cachedGroups?.groups ?? []);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>(() => {
    if (!cachedGroups) return [];
    const set = new Set(cachedGroups.trackedIds);
    return cachedGroups.groups.filter((g) => set.has(g.id));
  });
  const [trips, setTrips] = React.useState<PaytrolTrip[]>(() => cachedTrips ?? []);
  const [query, setQuery] = React.useState("");
  const [groupFilter, setGroupFilter] = React.useState<string>("all");
  const [loading, setLoading] = React.useState(() => cachedTrips === null);
  const [editing, setEditing] = React.useState<PaytrolTrip | null>(null);
  const [expandedPhoto, setExpandedPhoto] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!token) return;
    if (!readPaytrolCache(token, "trips")) setLoading(true);
    try {
      const [p, gRes, t, v] = await Promise.all([
        api.getProfile(),
        api.listAllGroups().catch(() => ({ groups: [] as PaytrolGroup[], trackedIds: [] as string[] })),
        api.listTrips(),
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load trips.");
    } finally {
      setLoading(false);
    }
  }, [api, token]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleDelete = async (trip: PaytrolTrip) => {
    if (!window.confirm(`Delete "${trip.name || `${trip.distanceKm} km drive`}"? This also removes the expense in SplitEco.`)) {
      return;
    }
    try {
      await api.deleteTrip(trip.id);
      setTrips((prev) => prev.filter((t) => t.id !== trip.id));
      setToast("Trip deleted from Paytrol & SplitEco");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete trip.");
    }
  };

  const currency = profile?.currency || "INR";

  const filterLabels = React.useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; label: string }> = [{ id: "all", label: "All" }];
    for (const t of trips) {
      const id = t.splitecoGroupId || "__direct__";
      if (!seen.has(id)) {
        seen.add(id);
        list.push({ id, label: t.splitecoGroupId ? t.splitecoGroupName : "Direct splits" });
      }
    }
    return list;
  }, [trips]);

  const filtered = trips.filter((t) => {
    if (groupFilter !== "all") {
      const id = t.splitecoGroupId || "__direct__";
      if (id !== groupFilter) return false;
    }
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      (t.name ?? "").toLowerCase().includes(q) ||
      t.splitecoGroupName.toLowerCase().includes(q) ||
      t.participants.some((p) => p.displayName.toLowerCase().includes(q))
    );
  });

  const summary = React.useMemo(() => {
    const cost = filtered.reduce((acc, t) => acc + t.totalCost, 0);
    const km = filtered.reduce((acc, t) => acc + t.distanceKm, 0);
    return { count: filtered.length, cost, km };
  }, [filtered]);

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Trips</h1>
          <p className="text-xs text-slate-500">Fuel splits synced with SplitEco</p>
        </header>

        {!loading && trips.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-xs">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Trips</p>
              <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">{summary.count}</p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-xs">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Distance</p>
              <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">{summary.km.toFixed(1)} km</p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-xs">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total</p>
              <p className="mt-0.5 text-base font-extrabold text-[#166534] tabular-nums">
                {formatMoney(summary.cost, currency)}
              </p>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search trips, groups, or riders…"
              className="w-full rounded-2xl border border-slate-200/90 bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 shadow-xs outline-none focus:border-[#166534]"
            />
          </div>

          {filterLabels.length > 2 && (
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {filterLabels.map((item) => {
                const active = groupFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setGroupFilter(item.id)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-[#166534] bg-[#166534] text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {error && <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">{error}</p>}

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-32 rounded-2xl bg-white" />
            <div className="h-32 rounded-2xl bg-white" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-xs">
            <p className="text-sm font-bold text-slate-800">No trips found</p>
            <p className="mt-1 text-xs text-slate-500">Tap Scan below to capture your next trip meter.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((trip) => (
              <article
                key={trip.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="truncate text-base font-bold text-slate-900">
                        {trip.name || `${trip.distanceKm} km drive`}
                      </h2>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                        {trip.splitecoGroupName}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {formatRelativeDate(trip.tripDate, trip.createdAt)} · {trip.distanceKm} km ÷ {trip.avgMileageKmpl}{" "}
                      km/L = {trip.fuelUsedLiters} L × {formatMoney(trip.fuelPricePerLiter, currency)}/L
                    </p>
                  </div>
                  <p className="shrink-0 text-base font-extrabold text-[#166534] tabular-nums">
                    {formatMoney(trip.totalCost, currency)}
                  </p>
                </div>

                {trip.photoUrl && (
                  <div>
                    {expandedPhoto === trip.id ? (
                      <div className="overflow-hidden rounded-xl bg-black">
                        <AuthPhoto src={trip.photoUrl} alt="Dashboard proof" className="max-h-64 w-full object-contain" />
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setExpandedPhoto(expandedPhoto === trip.id ? null : trip.id)}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#166534]"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {expandedPhoto === trip.id ? "Hide photo proof" : "View dashboard photo"}
                    </button>
                  </div>
                )}

                <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                  {trip.participants.map((p) => (
                    <div key={p.sub} className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={p.displayName} seed={p.sub} size="xs" />
                        <span className="truncate font-medium text-slate-700">
                          {p.displayName}
                          {p.customPercentage !== null && p.customPercentage !== undefined
                            ? ` (${p.customPercentage}%)`
                            : p.customKm !== null && p.customKm !== undefined
                              ? ` (${p.customKm} km)`
                              : ""}
                        </span>
                      </div>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {formatMoney(p.shareAmount, currency)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-2.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    {trip.changedInSpliteco ? (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 text-amber-500" /> Changed in SplitEco
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#166534]" /> Synced to SplitEco
                      </>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(trip)}
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition active:scale-95 hover:bg-slate-200"
                    >
                      <Edit2 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(trip)}
                      className="inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-600 transition active:scale-95 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      <TripSheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        profile={profile}
        groups={groups}
        allGroups={allGroups}
        vehicles={vehicles}
        trips={trips}
        onGroupsChanged={() => void load()}
        onSaved={(updated) => {
          setTrips((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          setToast("Trip updated in SplitEco");
        }}
        editingTrip={editing}
      />
    </MobileShell>
  );
}
