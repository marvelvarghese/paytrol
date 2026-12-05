"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Plus, UserPlus, Users } from "lucide-react";
import type { PaytrolBalancesResponse, PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { SkeletonRows } from "@/components/paytrol/Skeleton";
import { useRealtimeEvents } from "@/components/paytrol/NotificationsProvider";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Money, money } from "@/components/paytrol/Money";
import { PageDrawer, usePageDrawer } from "@/components/paytrol/PageDrawer";
import { Sheet } from "@/components/paytrol/Sheet";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { buildFriends, netForGroup, shortWhen } from "@/lib/paytrol-people";
import { useSession } from "@/lib/session";

type Sub = "people" | "groups";
type SheetKind = null | "friend" | "group";

function CollapseButton({ label }: { label: string }) {
  const { setExpanded } = usePageDrawer();
  return (
    <button type="button" onClick={() => setExpanded(false)} className="pt-press flex items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3 py-2">
      <ChevronDown className="h-4 w-4 text-[var(--pt-mut)]" />
      <span className="text-xs font-bold tabular-nums text-[var(--pt-ink)]">{label}</span>
    </button>
  );
}

export default function FriendsPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [allGroups, setAllGroups] = React.useState<PaytrolGroup[]>(() => cachedGroups?.groups ?? []);
  const [trackedIds, setTrackedIds] = React.useState<Set<string>>(() => new Set(cachedGroups?.trackedIds ?? []));
  const [trips, setTrips] = React.useState<PaytrolTrip[]>(() => readPaytrolCache(token, "trips") ?? []);
  const [loaded, setLoaded] = React.useState(() => cachedGroups !== null);
  const [balances, setBalances] = React.useState<PaytrolBalancesResponse | null>(() => readPaytrolCache(token, "balances"));
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => readPaytrolCache(token, "profile"));

  const [sub, setSub] = React.useState<Sub>("people");
  const [sheet, setSheet] = React.useState<SheetKind>(null);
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
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your friends.");
    } finally {
      setLoaded(true);
    }
  }, [api, token]);

  React.useEffect(() => {
    void load();
  }, [load]);
  useRealtimeEvents(["trip.", "payment.", "group."], () => void load());

  const tracked = React.useMemo(() => allGroups.filter((g) => trackedIds.has(g.id)), [allGroups, trackedIds]);
  const untracked = React.useMemo(() => allGroups.filter((g) => !trackedIds.has(g.id)), [allGroups, trackedIds]);
  const mySub = balances?.currentSub ?? profile?.splitecoSub ?? null;
  const currency = profile?.currency || "INR";

  const friends = React.useMemo(() => buildFriends(tracked, trips, balances, mySub, currency), [tracked, trips, balances, mySub, currency]);
  const owedToMe = friends.reduce((acc, f) => acc + Math.max(0, f.netCents), 0) / 100;

  const groupStats = React.useMemo(() => {
    const out = new Map<string, { trips: number; km: number; net: number }>();
    for (const g of tracked) {
      const gt = trips.filter((t) => t.splitecoGroupId === g.id);
      out.set(g.id, {
        trips: gt.length,
        km: Math.round(gt.reduce((a, t) => a + t.distanceKm, 0)),
        net: netForGroup(balances, g.id, mySub) / 100,
      });
    }
    return out;
  }, [tracked, trips, balances, mySub]);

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
      setToast(`Created "${created.name}"`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  };

  const roundBtn = "pt-rb pt-press";

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <PageDrawer
        resting={
          <>
            <h1 className="pt-title">Friends</h1>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="New group" onClick={() => { setError(null); setSheet("group"); }} className={roundBtn}>
                <Users className="h-4 w-4" />
              </button>
              <button type="button" aria-label="Add friend" onClick={() => { setError(null); setSheet("friend"); }} className={roundBtn}>
                <UserPlus className="h-4 w-4" />
              </button>
            </div>
          </>
        }
        expandedBar={
          <>
            <CollapseButton label={`Get back · ${money(owedToMe, currency, true)}`} />
            <button type="button" onClick={() => setSheet(sub === "groups" ? "group" : "friend")} className="pt-btn pt-primary h-9 px-4 text-xs">
              <Plus className="h-3.5 w-3.5" />
              {sub === "groups" ? "Group" : "Friend"}
            </button>
          </>
        }
        hero={
          <div className="px-5 pb-5">
            <span className="text-xs font-medium text-[var(--pt-mut)]">You get back</span>
            <div className="pt-money mt-0.5 text-[34px] leading-tight">
              <Money amount={owedToMe} currency={currency} />
            </div>
          </div>
        }
        handle={
          <div className="pt-seg grid-cols-2" role="group" aria-label="Show">
            <button type="button" aria-pressed={sub === "people"} onClick={() => setSub("people")} className="pt-press">
              People ({friends.length})
            </button>
            <button type="button" aria-pressed={sub === "groups"} onClick={() => setSub("groups")} className="pt-press">
              Groups ({tracked.length})
            </button>
          </div>
        }
      >
        {error && <p className="py-3 text-center text-sm text-[var(--pt-neg)]">{error}</p>}

        {!loaded ? (
          <SkeletonRows rows={5} label="Loading friends" />
        ) : sub === "people" ? (
          friends.length === 0 ? (
            <div className="pt-pop py-10 text-center">
              <p className="pt-display font-bold">No friends yet</p>
              <button type="button" onClick={() => { setError(null); setSheet("friend"); }} className="pt-btn pt-tint mt-3">
                <UserPlus className="h-4 w-4" /> Add a friend
              </button>
            </div>
          ) : (
            friends.map((f, idx) => (
              <div key={f.sub} style={{ "--i": idx } as React.CSSProperties} className="pt-stagger flex items-center justify-between gap-3 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={f.displayName} seed={f.sub} src={f.avatarUrl} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-[15px] font-semibold">{f.displayName}</p>
                      {f.isGuest && (
                        <span className="rounded-md bg-[var(--pt-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pt-mut)]">Guest</span>
                      )}
                    </div>
                    <p className="truncate text-xs text-[var(--pt-mut)]">
                      {f.lastTrip ? `${f.lastTrip.name || `${f.lastTrip.distanceKm} km`} · ${shortWhen(f.lastTrip)}` : "No recent trips"}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {f.netCents === 0 ? (
                    <span className="text-xs font-semibold text-[var(--pt-faint)]">Settled</span>
                  ) : (
                    <>
                      <p className="pt-display text-[15px] font-bold tabular-nums">{money(Math.abs(f.netCents) / 100, f.currency)}</p>
                      <p className={`text-[11px] font-semibold ${f.netCents > 0 ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>
                        {f.netCents > 0 ? "Owes you" : "You owe"}
                      </p>
                    </>
                  )}
                </div>
              </div>
            ))
          )
        ) : tracked.length === 0 ? (
          <div className="pt-pop py-10 text-center">
            <p className="pt-display font-bold">No groups yet</p>
            <button type="button" onClick={() => { setError(null); setSheet("group"); }} className="pt-btn pt-tint mt-3">
              <Plus className="h-4 w-4" /> Add a group
            </button>
          </div>
        ) : (
          tracked.map((g, idx) => {
            const s = groupStats.get(g.id) ?? { trips: 0, km: 0, net: 0 };
            return (
              <Link
                key={g.id}
                href={`/group?id=${encodeURIComponent(g.id)}`}
                style={{ "--i": idx } as React.CSSProperties}
                className="pt-stagger pt-press -mx-1 flex w-full items-center justify-between gap-3 rounded-xl px-1 py-4 text-left hover:bg-[var(--pt-soft)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex shrink-0 items-center -space-x-2">
                    {g.members.slice(0, 3).map((m) => (
                      <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="sm" className="ring-2 ring-[var(--pt-card)]" />
                    ))}
                  </div>
                  <div className="min-w-0">
                    <p className="pt-display truncate text-[15px] font-bold">{g.name}</p>
                    <p className="mt-0.5 text-xs tabular-nums text-[var(--pt-mut)]">
                      {s.trips} trips · {s.km} km · {g.members.length} members
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <div className="text-right">
                    {s.net > 0.005 ? (
                      <>
                        <p className="pt-display text-sm font-bold tabular-nums text-[var(--pt-pos)]">+{money(s.net, currency)}</p>
                        <p className="text-[10px] text-[var(--pt-faint)]">Get back</p>
                      </>
                    ) : s.net < -0.005 ? (
                      <>
                        <p className="pt-display text-sm font-bold tabular-nums text-[var(--pt-neg)]">−{money(-s.net, currency)}</p>
                        <p className="text-[10px] text-[var(--pt-faint)]">You owe</p>
                      </>
                    ) : (
                      <span className="text-xs font-semibold text-[var(--pt-faint)]">Settled</span>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 text-[var(--pt-faint)]" />
                </div>
              </Link>
            );
          })
        )}
      </PageDrawer>

      <Sheet open={sheet === "friend"} onClose={() => setSheet(null)} title="Add friend">
        {tracked.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--pt-mut)]">Friends live in a group. Create or add one first.</p>
            <button type="button" onClick={() => { setError(null); setSheet("group"); }} className="pt-btn pt-primary h-12 w-full text-sm">
              New group
            </button>
          </div>
        ) : (
          <form onSubmit={addFriend} className="space-y-3">
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" className="pt-field" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (leave empty for a guest rider)" aria-label="Email" className="pt-field" />
            <div className="flex gap-2 overflow-x-auto scrollbar-none" role="radiogroup" aria-label="Group">
              {tracked.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="radio"
                  aria-checked={intoGroup === g.id}
                  onClick={() => setIntoGroup(g.id)}
                  className={`pt-press shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-semibold ${
                    intoGroup === g.id ? "bg-[var(--pt-p)] text-[var(--pt-onp)]" : "bg-[var(--pt-soft)] text-[var(--pt-mut)]"
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
            {error && <p role="alert" className="text-sm text-[var(--pt-neg)]">{error}</p>}
            <button type="submit" disabled={busy || !name.trim()} className="pt-btn pt-primary h-12 w-full text-sm disabled:opacity-50">
              {busy ? "Adding…" : "Add friend"}
            </button>
          </form>
        )}
      </Sheet>

      <Sheet open={sheet === "group"} onClose={() => setSheet(null)} title="New group">
        <form onSubmit={createGroup} className="space-y-3">
          <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="Group name" aria-label="Group name" className="pt-field" />
          {error && <p role="alert" className="text-sm text-[var(--pt-neg)]">{error}</p>}
          <button type="submit" disabled={busy || !newGroup.trim()} className="pt-btn pt-primary h-12 w-full text-sm disabled:opacity-50">
            Create group
          </button>
        </form>
        {untracked.length > 0 && (
          <div>
            <h3 className="pt-display mb-1 text-sm font-bold">From SplitEco</h3>
            <div className="max-h-[40vh] divide-y divide-[var(--pt-line)] overflow-y-auto">
              {untracked.map((g) => (
                <div key={g.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex shrink-0 -space-x-2">
                    {g.members.slice(0, 3).map((m) => (
                      <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="xs" className="ring-2 ring-[var(--pt-card)]" />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{g.name}</span>
                  <button type="button" className="pt-btn pt-tint h-9" onClick={() => void track(g)}>
                    Add
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Sheet>
    </MobileShell>
  );
}
