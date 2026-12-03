"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Image as ImageIcon, Pencil, Search, Trash2 } from "lucide-react";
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

  const week = React.useMemo(() => {
    const now = new Date();
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - i));
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { key, label: d.toLocaleDateString("en-IN", { weekday: "narrow" }), cost: 0 };
    });
    const byKey = new Map(days.map((d) => [d.key, d]));
    for (const t of trips) {
      const raw = t.tripDate || t.createdAt;
      let key = raw.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const d = new Date(raw);
        if (Number.isFinite(d.getTime())) {
          key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }
      }
      const day = byKey.get(key);
      if (day) day.cost += t.totalCost;
    }
    const total = days.reduce((a, d) => a + d.cost, 0);
    const max = Math.max(1, ...days.map((d) => d.cost));
    return { days, total, max };
  }, [trips]);

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <header className="flex items-center justify-between pt-2">
        <h1 className="pt-title">Trips</h1>
      </header>

      <section className="pt-glass mt-5 p-5">
        <span className="pt-aur -right-16 -bottom-24 h-[180px] w-[180px]" />
        <p className="relative text-[15px] text-[var(--pt-mut)]">Fuel spent this week</p>
        <p className="pt-money relative text-[38px] leading-tight">{formatMoney(week.total, currency)}</p>
        <div className="relative mt-4 flex h-20 items-end justify-between gap-2" aria-hidden="true">
          {week.days.map((d, i) => (
            <div key={d.key} className="flex flex-1 flex-col items-center gap-1.5">
              <div
                className="w-1.5 rounded-full bg-[var(--pt-ink)]"
                style={{
                  height: `${Math.max(6, (d.cost / week.max) * 56)}px`,
                  opacity: i === 6 ? 1 : d.cost > 0 ? 0.45 : 0.15,
                }}
              />
              <span className={`text-[11px] ${i === 6 ? "font-semibold text-[var(--pt-ink)]" : "text-[var(--pt-mut)]"}`}>{d.label}</span>
            </div>
          ))}
        </div>
        {!loading && trips.length > 0 && (
          <p className="relative mt-3 text-[13px] text-[var(--pt-mut)] tabular-nums">
            {summary.count} trips · {summary.km.toFixed(1)} km · {formatMoney(summary.cost, currency)} in all
          </p>
        )}
      </section>

      <div className="mt-4 space-y-2">
        <label className="flex h-11 items-center gap-2 rounded-full bg-[var(--pt-card)] px-4 shadow-[0_2px_10px_var(--pt-shadow)]">
          <Search className="h-4 w-4 text-[var(--pt-mut)]" />
          <span className="sr-only">Search trips</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search trips, groups, riders"
            className="flex-1 bg-transparent text-[15px] text-[var(--pt-ink)] outline-none"
          />
        </label>

        {filterLabels.length > 2 && (
          <div className="-mx-[22px] flex gap-2 overflow-x-auto px-[22px] scrollbar-none">
            {filterLabels.map((item) => {
              const active = groupFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGroupFilter(item.id)}
                  className={active ? "pt-pill pt-blk h-9 shrink-0 px-3.5 text-[13px]" : "pt-pill h-9 shrink-0 px-3.5 text-[13px]"}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <section className="pt-sheet -mx-[22px] mt-4 min-h-[40vh] px-[22px] pb-6 pt-2">
        <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
        <h2 className="pt-3 pb-1 text-center text-lg font-medium">All trips</h2>
        {error && <p className="py-2 text-center text-sm text-[var(--pt-neg)]">{error}</p>}

        {loading ? (
          <div className="space-y-3 py-2 animate-pulse">
            <div className="h-16 rounded-[18px] bg-[var(--pt-soft)]" />
            <div className="h-16 rounded-[18px] bg-[var(--pt-soft)]" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--pt-mut)]">No trips found</p>
        ) : (
          <div className="divide-y divide-[var(--pt-line)]">
            {filtered.map((trip) => (
              <article key={trip.id} className="space-y-2.5 py-3.5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-semibold text-[var(--pt-ink)]">
                      {trip.name || `${trip.distanceKm} km drive`}
                    </h3>
                    <p className="mt-0.5 truncate text-xs text-[var(--pt-mut)] tabular-nums">
                      {formatRelativeDate(trip.tripDate, trip.createdAt)} · {trip.splitecoGroupName} · {trip.distanceKm} km ÷{" "}
                      {trip.avgMileageKmpl} km/L × {formatMoney(trip.fuelPricePerLiter, currency)}/L
                    </p>
                  </div>
                  <p className="shrink-0 text-base font-semibold text-[var(--pt-ink)] tabular-nums">
                    {formatMoney(trip.totalCost, currency)}
                  </p>
                </div>

                {trip.photoUrl && expandedPhoto === trip.id && (
                  <div className="overflow-hidden rounded-[18px] bg-black">
                    <AuthPhoto src={trip.photoUrl} alt="Dashboard proof" className="max-h-64 w-full object-contain" />
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {trip.participants.map((p) => (
                    <span key={p.sub} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--pt-soft)] py-1 pl-1 pr-2.5 text-xs">
                      <Avatar name={p.displayName} seed={p.sub} size="xs" />
                      <span className="max-w-[90px] truncate font-medium text-[var(--pt-ink)]">
                        {p.displayName}
                        {p.customPercentage !== null && p.customPercentage !== undefined
                          ? ` (${p.customPercentage}%)`
                          : p.customKm !== null && p.customKm !== undefined
                            ? ` (${p.customKm} km)`
                            : ""}
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--pt-ink)]">{formatMoney(p.shareAmount, currency)}</span>
                    </span>
                  ))}
                </div>

                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--pt-mut)]">
                    {trip.changedInSpliteco ? (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 text-amber-500" /> Changed in SplitEco
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Synced
                      </>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    {trip.photoUrl && (
                      <button
                        type="button"
                        aria-label={expandedPhoto === trip.id ? "Hide photo proof" : "View dashboard photo"}
                        aria-pressed={expandedPhoto === trip.id}
                        onClick={() => setExpandedPhoto(expandedPhoto === trip.id ? null : trip.id)}
                        className="pt-rb h-9 w-9 bg-[var(--pt-soft)] shadow-none"
                      >
                        <ImageIcon className="h-4 w-4" strokeWidth={1.8} />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Edit trip"
                      onClick={() => setEditing(trip)}
                      className="pt-rb h-9 w-9 bg-[var(--pt-soft)] shadow-none"
                    >
                      <Pencil className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete trip"
                      onClick={() => void handleDelete(trip)}
                      className="pt-rb h-9 w-9 bg-[var(--pt-soft)] text-[var(--pt-neg)] shadow-none"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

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
