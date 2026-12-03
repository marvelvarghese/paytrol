"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Search, UserPlus, X } from "lucide-react";
import type { PaytrolBalancesResponse, PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { buildFriends, netForGroup, shortWhen } from "@/lib/paytrol-people";
import { useSession } from "@/lib/session";

type Sheet = null | "add" | "groups";

export default function FriendsPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [allGroups, setAllGroups] = React.useState<PaytrolGroup[]>(() => cachedGroups?.groups ?? []);
  const [trackedIds, setTrackedIds] = React.useState<Set<string>>(() => new Set(cachedGroups?.trackedIds ?? []));
  const [trips, setTrips] = React.useState<PaytrolTrip[]>(() => readPaytrolCache(token, "trips") ?? []);
  const [balances, setBalances] = React.useState<PaytrolBalancesResponse | null>(() => readPaytrolCache(token, "balances"));
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => readPaytrolCache(token, "profile"));

  const [query, setQuery] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [sheet, setSheet] = React.useState<Sheet>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [intoGroup, setIntoGroup] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);
  const [newGroup, setNewGroup] = React.useState("");

  const load = React.useCallback(async () => {
    if (!token) return;
    try {
      const [g, t, b, p] = await Promise.all([
        api.listAllGroups(),
        api.listTrips().catch(() => [] as PaytrolTrip[]),
        api.getBalances().catch(() => null),
        api.getProfile().catch(() => null),
      ]);
      setAllGroups(g.groups);
      setTrackedIds(new Set(g.trackedIds));
      setTrips(t);
      writePaytrolCache(token, "allGroups", g);
      writePaytrolCache(token, "trips", t);
      if (b) {
        setBalances(b);
        writePaytrolCache(token, "balances", b);
      }
      if (p) {
        setProfile(p);
        writePaytrolCache(token, "profile", p);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your friends.");
    }
  }, [api, token]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const tracked = React.useMemo(() => allGroups.filter((g) => trackedIds.has(g.id)), [allGroups, trackedIds]);
  const untracked = React.useMemo(() => allGroups.filter((g) => !trackedIds.has(g.id)), [allGroups, trackedIds]);
  const mySub = balances?.currentSub ?? profile?.splitecoSub ?? null;
  const currency = profile?.currency || "INR";

  const friends = React.useMemo(
    () => buildFriends(tracked, trips, balances, mySub, currency),
    [tracked, trips, balances, mySub, currency],
  );
  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? friends.filter((f) => f.displayName.toLowerCase().includes(q)) : friends;
  }, [friends, query]);
  const owedToMe = friends.reduce((acc, f) => acc + Math.max(0, f.netCents), 0);

  React.useEffect(() => {
    if (!intoGroup && tracked[0]) setIntoGroup(tracked[0].id);
  }, [tracked, intoGroup]);

  const addFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !intoGroup) return;
    setBusy(true);
    setError(null);
    try {
      await api.addGroupMember(intoGroup, {
        displayName: name.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
      });
      setToast(email.trim() ? `Added ${name.trim()}` : `Added ${name.trim()} as a guest`);
      setName("");
      setEmail("");
      setSheet(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add friend.");
    } finally {
      setBusy(false);
    }
  };

  const track = async (g: PaytrolGroup) => {
    try {
      await api.trackGroup(g.id);
      setTrackedIds((prev) => new Set(prev).add(g.id));
      setToast(`Added ${g.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add group.");
    }
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroup.trim()) return;
    setBusy(true);
    try {
      const created = await api.createGroup(newGroup.trim());
      setNewGroup("");
      setSheet(null);
      setToast(`Created ${created.name}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <header className="flex items-center justify-between pt-2">
        <h1 className="pt-title">Friends</h1>
        <span className="flex gap-2.5">
          <button type="button" aria-label="Search friends" className="pt-rb" onClick={() => setSearching((v) => !v)}>
            <Search className="h-5 w-5" strokeWidth={1.8} />
          </button>
          <button type="button" aria-label="Add friend" className="pt-rb pt-blk" onClick={() => setSheet("add")}>
            <UserPlus className="h-5 w-5" strokeWidth={1.8} />
          </button>
        </span>
      </header>

      {searching && (
        <label className="mt-4 flex h-11 items-center gap-2 rounded-full bg-[var(--pt-card)] px-4 shadow-[0_2px_10px_var(--pt-shadow)]">
          <Search className="h-4 w-4 text-[var(--pt-mut)]" />
          <span className="sr-only">Search friends</span>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="flex-1 bg-transparent text-[15px] outline-none"
          />
        </label>
      )}

      <div className="mt-5">
        <p className="text-[15px] text-[var(--pt-mut)]">You get back</p>
        <p className="pt-money text-[38px] leading-tight">{formatMoney(owedToMe / 100, currency)}</p>
      </div>

      <div className="mt-5 flex items-center justify-between">
        <h2 className="text-base font-semibold">Groups</h2>
        <button type="button" className="pt-pill h-8 px-3 text-[13px]" onClick={() => setSheet("groups")}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2} /> Add
        </button>
      </div>
      <div className="-mx-[22px] mt-3 flex gap-3 overflow-x-auto px-[22px] pb-3 scrollbar-none">
        {tracked.length === 0 && (
          <button
            type="button"
            onClick={() => setSheet("groups")}
            className="flex h-[124px] w-[200px] shrink-0 flex-col items-center justify-center gap-2 rounded-[26px] border-[1.5px] border-dashed border-[var(--pt-mut)] text-sm font-medium text-[var(--pt-mut)]"
          >
            <Plus className="h-5 w-5" /> Add a group
          </button>
        )}
        {tracked.map((g, i) => {
          const mine = netForGroup(balances, g.id, mySub);
          return (
            <Link key={g.id} href={`/group?id=${encodeURIComponent(g.id)}`} className="pt-glass block h-[124px] w-[210px] shrink-0 p-4">
              {i === 0 && <span className="pt-aur -right-16 -bottom-20 h-[150px] w-[150px]" />}
              <span className="relative block truncate text-base font-semibold">{g.name}</span>
              <span className="relative mt-3 flex -space-x-2">
                {g.members.slice(0, 5).map((m) => (
                  <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="xs" className="ring-2 ring-[var(--pt-card)]" />
                ))}
              </span>
              <span className="relative mt-2.5 block text-[13px] text-[var(--pt-mut)]">
                {mine > 0
                  ? `You get back ${formatMoney(mine / 100, currency)}`
                  : mine < 0
                    ? `You owe ${formatMoney(-mine / 100, currency)}`
                    : `${g.members.length} people · settled`}
              </span>
            </Link>
          );
        })}
      </div>

      <section className="pt-sheet -mx-[22px] mt-2 min-h-[40vh] px-[22px] pb-6 pt-2">
        <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
        <h2 className="pt-3 pb-1 text-center text-lg font-medium">People</h2>
        {error && <p className="py-2 text-center text-sm text-[var(--pt-neg)]">{error}</p>}
        {shown.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--pt-mut)]">{query ? "No one by that name" : "No friends yet"}</p>
        ) : (
          shown.map((f) => (
            <div key={f.sub} className="flex items-center gap-3 py-2.5">
              <Avatar name={f.displayName} seed={f.sub} src={f.avatarUrl} size="lg" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 truncate text-base font-semibold">
                  {f.displayName}
                  {f.isGuest && (
                    <span className="rounded-full bg-[var(--pt-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--pt-mut)]">Guest</span>
                  )}
                </span>
                <span className="block truncate text-xs text-[var(--pt-mut)]">
                  {f.lastTrip ? `${f.lastTrip.name || `${f.lastTrip.distanceKm} km`} · ${shortWhen(f.lastTrip)}` : "No trips yet"}
                </span>
              </span>
              <span className="shrink-0 text-right">
                {f.netCents === 0 ? (
                  <span className="text-xs text-[var(--pt-mut)]">Settled</span>
                ) : (
                  <>
                    <span className="block text-base font-semibold tabular-nums">{formatMoney(Math.abs(f.netCents) / 100, f.currency)}</span>
                    <span className={`block text-xs font-semibold ${f.netCents > 0 ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>
                      {f.netCents > 0 ? "Owes you" : "You owe"}
                    </span>
                  </>
                )}
              </span>
            </div>
          ))
        )}
      </section>

      {sheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30" onClick={() => setSheet(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={sheet === "add" ? "Add friend" : "Groups"}
            className="pt-sheet w-full max-w-md rounded-b-none px-[22px] pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
            <div className="flex items-center justify-between pt-3">
              <h2 className="text-[22px] font-medium tracking-tight">{sheet === "add" ? "Add friend" : "Groups"}</h2>
              <button type="button" aria-label="Close" className="pt-rb h-9 w-9 bg-[var(--pt-soft)] shadow-none" onClick={() => setSheet(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            {sheet === "add" ? (
              tracked.length === 0 ? (
                <p className="py-6 text-sm text-[var(--pt-mut)]">Add a group first, then add friends to it.</p>
              ) : (
                <form onSubmit={addFriend} className="mt-4 space-y-3">
                  <input
                    autoFocus
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name"
                    aria-label="Name"
                    className="h-12 w-full rounded-full bg-[var(--pt-soft)] px-5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
                  />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email (optional)"
                    aria-label="Email"
                    className="h-12 w-full rounded-full bg-[var(--pt-soft)] px-5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
                  />
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Group">
                    {tracked.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        role="radio"
                        aria-checked={intoGroup === g.id}
                        onClick={() => setIntoGroup(g.id)}
                        className={intoGroup === g.id ? "pt-pill pt-blk h-9 px-3.5 text-[13px]" : "pt-pill h-9 px-3.5 text-[13px] bg-[var(--pt-soft)] shadow-none"}
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                  <button type="submit" disabled={busy || !name.trim()} className="pt-pill pt-blk h-14 w-full justify-center text-base font-semibold disabled:opacity-50">
                    {busy ? "Adding…" : "Add friend"}
                  </button>
                </form>
              )
            ) : (
              <div className="mt-4 space-y-3">
                <form onSubmit={createGroup} className="flex gap-2">
                  <input
                    value={newGroup}
                    onChange={(e) => setNewGroup(e.target.value)}
                    placeholder="New group name"
                    aria-label="New group name"
                    className="h-12 min-w-0 flex-1 rounded-full bg-[var(--pt-soft)] px-5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
                  />
                  <button type="submit" disabled={busy || !newGroup.trim()} className="pt-pill pt-blk h-12 disabled:opacity-50">
                    Create
                  </button>
                </form>
                {untracked.length > 0 && <p className="pt-2 text-[13px] text-[var(--pt-mut)]">From SplitEco</p>}
                <div className="max-h-[40vh] overflow-y-auto">
                  {untracked.map((g) => (
                    <div key={g.id} className="flex items-center gap-3 py-2">
                      <span className="flex -space-x-2">
                        {g.members.slice(0, 3).map((m) => (
                          <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="xs" className="ring-2 ring-[var(--pt-card)]" />
                        ))}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{g.name}</span>
                      <button type="button" className="pt-pill h-9 px-3.5 text-[13px] bg-[var(--pt-soft)] shadow-none" onClick={() => void track(g)}>
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </MobileShell>
  );
}
