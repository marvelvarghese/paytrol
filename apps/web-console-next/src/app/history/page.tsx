"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, ChevronDown, ListFilter, Plus, Search } from "lucide-react";
import type { PaytrolGroup, PaytrolProfile, PaytrolTrip, PaytrolVehicle } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Money, money } from "@/components/paytrol/Money";
import { PageDrawer, usePageDrawer } from "@/components/paytrol/PageDrawer";
import { Toast } from "@/components/paytrol/Toast";
import { TripDetailSheet } from "@/components/paytrol/TripDetailSheet";
import { TripListRow } from "@/components/paytrol/TripListRow";
import { TripSheet } from "@/components/paytrol/TripSheet";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

type Filter = "all" | "paid" | "share";
const FILTER_TITLE: Record<Filter, string> = { all: "All trips", paid: "You paid", share: "Your share" };
const NEXT_FILTER: Record<Filter, Filter> = { all: "paid", paid: "share", share: "all" };

function dayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function tripKey(t: PaytrolTrip) {
  const raw = t.tripDate || t.createdAt;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? dayKey(d) : raw.slice(0, 10);
}

function CollapseChip({ label }: { label: string }) {
  const { setExpanded } = usePageDrawer();
  return (
    <button type="button" onClick={() => setExpanded(false)} className="pt-press flex items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3 py-2">
      <ChevronDown className="h-4 w-4 text-[var(--pt-mut)]" />
      <span className="text-xs font-bold tabular-nums text-[var(--pt-ink)]">{label}</span>
    </button>
  );
}

export default function HistoryPage() {
  const router = useRouter();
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
  const [searching, setSearching] = React.useState(false);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [weekOffset, setWeekOffset] = React.useState<0 | 1>(0);
  const [selectedDay, setSelectedDay] = React.useState(6);
  const [loading, setLoading] = React.useState(() => cachedTrips === null);
  const [detail, setDetail] = React.useState<PaytrolTrip | null>(null);
  const [editing, setEditing] = React.useState<PaytrolTrip | null>(null);
  const [template, setTemplate] = React.useState<PaytrolTrip | null>(null);
  const [flashId, setFlashId] = React.useState<string | null>(null);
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
      setDetail(null);
      setToast("Trip deleted from Paytrol & SplitEco");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete trip.");
    }
  };

  const currency = profile?.currency || "INR";
  const mySub = profile?.splitecoSub ?? null;
  const first = (profile?.displayName || "You").trim().charAt(0).toUpperCase() || "Y";

  // The last 14 days by day: this week (ending today) and the week before.
  const weeks = React.useMemo(() => {
    const now = new Date();
    const mk = (offset: number) =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - i) - offset * 7);
        return { key: dayKey(d), label: d.toLocaleDateString("en-IN", { weekday: "short" }), cost: 0 };
      });
    const cur = mk(0);
    const prev = mk(1);
    const byKey = new Map([...cur, ...prev].map((d) => [d.key, d]));
    for (const t of trips) {
      const day = byKey.get(tripKey(t));
      if (day) day.cost += t.totalCost;
    }
    const sum = (w: typeof cur) => w.reduce((a, d) => a + d.cost, 0);
    return { cur, prev, curTotal: sum(cur), prevTotal: sum(prev) };
  }, [trips]);

  const days = weekOffset === 0 ? weeks.cur : weeks.prev;
  const total = weekOffset === 0 ? weeks.curTotal : weeks.prevTotal;
  const change = weekOffset === 0 && weeks.prevTotal > 0 ? ((weeks.curTotal - weeks.prevTotal) / weeks.prevTotal) * 100 : null;

  const ticks = React.useMemo(() => {
    const maxDay = Math.max(1, ...days.map((d) => d.cost));
    const out: Array<{ day: number; peak: boolean; pct: number; key: string }> = [];
    days.forEach((d, i) => {
      const base = Math.max(d.cost, maxDay * 0.1);
      for (let s = 0; s < 5; s++) {
        const wave = Math.sin((i * 5 + s) * 0.45) * 0.14 + 0.86;
        const pct = Math.min(96, Math.max(22, Math.round((base / maxDay) * 85 * wave)));
        out.push({ day: i, peak: i === selectedDay && s === 2, pct, key: `${d.key}-${s}` });
      }
    });
    return out;
  }, [days, selectedDay]);

  const filtered = trips.filter((t) => {
    if (filter === "paid" && t.creatorSub !== mySub) return false;
    if (filter === "share" && t.creatorSub === mySub) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      (t.name ?? "").toLowerCase().includes(q) ||
      t.splitecoGroupName.toLowerCase().includes(q) ||
      t.participants.some((p) => p.displayName.toLowerCase().includes(q))
    );
  });

  const sheetOpen = Boolean(editing) || Boolean(template);

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <PageDrawer
        resting={
          <>
            <h1 className="pt-title text-[var(--pt-ink)]">Trips</h1>
            <div className="flex items-center gap-2">
              <Link href="/balances" aria-label="Balances" className="pt-rb pt-press">
                <Bell className="h-4 w-4" />
              </Link>
              <Link
                href="/profile"
                aria-label="Profile"
                className="pt-press flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--pt-chip)] text-sm font-bold text-white shadow-sm"
              >
                {first}
              </Link>
            </div>
          </>
        }
        expandedBar={
          <>
            <CollapseChip label={`Fuel · ${money(total, currency, true)}`} />
            <button type="button" onClick={() => router.push("/home")} className="pt-btn pt-primary pt-press h-9 px-4 text-xs">
              <Plus className="h-3.5 w-3.5" /> Log Trip
            </button>
          </>
        }
        hero={
          <>
            <div className="flex items-start justify-between px-5 pb-2 pt-1">
              <div>
                <span className="text-xs font-medium text-[var(--pt-mut)]">Fuel spent</span>
                <div className="pt-money mt-0.5 text-[34px] leading-tight text-[var(--pt-ink)]">
                  <Money amount={total} currency={currency} />
                </div>
                {change !== null && (
                  <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--pt-ink)]">
                    {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(1)}%{" "}
                    <span className="font-normal text-[var(--pt-mut)]">from last week</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setWeekOffset(weekOffset === 0 ? 1 : 0)}
                className="pt-btn pt-press h-9 px-4 text-xs"
                aria-label={weekOffset === 0 ? "Showing this week, switch to last week" : "Showing last week, switch to this week"}
              >
                {weekOffset === 0 ? "This week" : "Last week"}
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="relative px-5 pb-4 pt-4">
              <div className="relative flex h-24 items-end justify-between gap-[3px]">
                {ticks.map((tk) => (
                  <button
                    key={tk.key}
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => setSelectedDay(tk.day)}
                    style={{ height: `${tk.pct}%` }}
                    className={`relative flex-1 rounded-sm transition-all duration-300 ease-out ${
                      tk.peak ? "bg-[var(--pt-ink)] ptdark:bg-emerald-400" : "bg-slate-400/45 hover:bg-slate-500/70 ptdark:bg-white/20"
                    }`}
                  >
                    {tk.peak && (
                      <span className="pt-pop absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#0F1419] px-2.5 py-1 text-[11px] font-bold tabular-nums text-white shadow-md ptdark:bg-white ptdark:text-slate-950">
                        {money(days[tk.day]?.cost ?? 0, currency)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className="mt-2 grid grid-cols-7 text-center" role="radiogroup" aria-label="Day">
                {days.map((d, i) => (
                  <button
                    key={d.key}
                    type="button"
                    role="radio"
                    aria-checked={i === selectedDay}
                    onClick={() => setSelectedDay(i)}
                    className={`text-[11px] ${i === selectedDay ? "font-bold text-[var(--pt-ink)]" : "font-semibold text-[var(--pt-mut)]"}`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        }
        handle={
          <>
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setFilter(NEXT_FILTER[filter])}
                aria-label={`Filter: ${FILTER_TITLE[filter]}`}
                className="pt-rb pt-tint pt-press"
              >
                <ListFilter className="h-4 w-4" />
              </button>
              <h2 className="pt-display text-[15px] font-bold text-[var(--pt-ink)]">{FILTER_TITLE[filter]}</h2>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setSearching((v) => !v)}
                  aria-label="Search trips"
                  aria-pressed={searching}
                  className="pt-rb pt-tint pt-press"
                >
                  <Search className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => router.push("/home")} aria-label="Log a trip" className="pt-rb pt-tint pt-press">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
            {searching && (
              <label className="pt-pop mt-3 flex items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3.5 py-2.5">
                <Search className="h-4 w-4 text-[var(--pt-mut)]" />
                <span className="sr-only">Search trips</span>
                <input
                  autoFocus
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Trips, groups, riders"
                  className="flex-1 bg-transparent text-sm text-[var(--pt-ink)] outline-none"
                />
              </label>
            )}
          </>
        }
      >
        {error && <p className="py-3 text-center text-sm text-[var(--pt-neg)]">{error}</p>}
        {loading ? (
          <div className="space-y-3 py-3 animate-pulse">
            <div className="h-14 rounded-xl bg-[var(--pt-soft)]" />
            <div className="h-14 rounded-xl bg-[var(--pt-soft)]" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="pt-pop py-10 text-center text-sm text-[var(--pt-mut)]">No trips found</p>
        ) : (
          filtered.map((trip, i) => (
            <TripListRow
              key={trip.id}
              trip={trip}
              mySub={mySub}
              currency={currency}
              index={i}
              showKm
              flash={flashId === trip.id}
              onOpen={() => setDetail(trip)}
              onRepeat={() => setTemplate(trip)}
            />
          ))
        )}
      </PageDrawer>

      <TripDetailSheet
        trip={detail}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        mySub={mySub}
        currency={currency}
        onEdit={(t) => {
          setDetail(null);
          setEditing(t);
        }}
        onRepeat={(t) => {
          setDetail(null);
          setTemplate(t);
        }}
        onDelete={(t) => void handleDelete(t)}
      />

      <TripSheet
        open={sheetOpen}
        onClose={() => {
          setEditing(null);
          setTemplate(null);
        }}
        profile={profile}
        groups={groups}
        allGroups={allGroups}
        vehicles={vehicles}
        trips={trips}
        onGroupsChanged={() => void load()}
        onSaved={(saved) => {
          if (editing) {
            setTrips((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
            setToast("Trip updated in SplitEco");
          } else {
            setTrips((prev) => [saved, ...prev]);
            setFlashId(saved.id);
            setTimeout(() => setFlashId(null), 900);
            setToast(`Repeated "${saved.name || "trip"}" (${money(saved.totalCost, currency)})`);
          }
          setEditing(null);
          setTemplate(null);
        }}
        editingTrip={editing}
        templateTrip={template}
      />
    </MobileShell>
  );
}
