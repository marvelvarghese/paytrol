"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Edit2, Image as ImageIcon, Search, Trash2 } from "lucide-react";
import type { PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

export default function HistoryPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [profile, setProfile] = React.useState<PaytrolProfile | null>(null);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>([]);
  const [trips, setTrips] = React.useState<PaytrolTrip[]>([]);
  const [query, setQuery] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<PaytrolTrip | null>(null);
  const [expandedPhoto, setExpandedPhoto] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [p, g, t] = await Promise.all([
        api.getProfile(),
        api.listGroups().catch(() => [] as PaytrolGroup[]),
        api.listTrips(),
      ]);
      setProfile(p);
      setGroups(g);
      setTrips(t);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete trip.");
    }
  };

  const currency = profile?.currency || "INR";
  const filtered = trips.filter((t) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      (t.name ?? "").toLowerCase().includes(q) ||
      t.splitecoGroupName.toLowerCase().includes(q) ||
      t.participants.some((p) => p.displayName.toLowerCase().includes(q))
    );
  });

  return (
    <MobileShell>
      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Trips</h1>
          <p className="text-xs text-slate-500">Fuel splits synced with your SplitEco groups</p>
        </header>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search trips, groups, or riders…"
            className="w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 shadow-sm"
          />
        </div>

        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-32 rounded-2xl bg-white" />
            <div className="h-32 rounded-2xl bg-white" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm border border-slate-200/70">
            <p className="text-sm font-semibold text-slate-800">No trips found</p>
            <p className="mt-1 text-xs text-slate-500">Tap Scan below to capture your next trip meter.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((trip) => (
              <article key={trip.id} className="rounded-2xl bg-white p-4 shadow-sm border border-slate-200/70 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="truncate text-base font-bold text-slate-900">
                        {trip.name || `${trip.distanceKm} km drive`}
                      </h2>
                      <span className="rounded-full bg-[#dcfce7] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                        {trip.splitecoGroupName}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {trip.tripDate || new Date(trip.createdAt).toLocaleDateString()} ·{" "}
                      {trip.distanceKm} km ÷ {trip.avgMileageKmpl} km/L = {trip.fuelUsedLiters} L ×{" "}
                      {formatMoney(trip.fuelPricePerLiter, currency)}/L
                    </p>
                  </div>
                  <p className="shrink-0 text-base font-extrabold text-[#166534]">
                    {formatMoney(trip.totalCost, currency)}
                  </p>
                </div>

                {trip.photoUrl && (
                  <div>
                    {expandedPhoto === trip.id ? (
                      <div className="overflow-hidden rounded-xl bg-black">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={trip.photoUrl} alt="Dashboard proof" className="max-h-64 w-full object-contain" />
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

                <div className="space-y-1 border-t border-slate-100 pt-2.5">
                  {trip.participants.map((p) => (
                    <div key={p.sub} className="flex items-center justify-between text-xs">
                      <span className="text-slate-700 font-medium">
                        {p.displayName}
                        {p.customPercentage !== null && p.customPercentage !== undefined
                          ? ` (${p.customPercentage}%)`
                          : p.customKm !== null && p.customKm !== undefined
                            ? ` (${p.customKm} km)`
                            : ""}
                      </span>
                      <span className="font-semibold text-slate-900">{formatMoney(p.shareAmount, currency)}</span>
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
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      <Edit2 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(trip)}
                      className="inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-600"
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
        trips={trips}
        onGroupsChanged={() => void load()}
        onSaved={(updated) => setTrips((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))}
        editingTrip={editing}
      />
    </MobileShell>
  );
}
