"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Car, ChevronDown, ChevronLeft, EyeOff, MoreVertical, Plus, Share2, UserPlus, Wallet, X } from "lucide-react";
import type { PaytrolBalancesResponse, PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { SkeletonBlock, SkeletonRows } from "@/components/paytrol/Skeleton";
import { useRealtimeEvents } from "@/components/paytrol/NotificationsProvider";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Money, money } from "@/components/paytrol/Money";
import { PageDrawer, usePageDrawer } from "@/components/paytrol/PageDrawer";
import { Sheet } from "@/components/paytrol/Sheet";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { netByPerson, netForGroup } from "@/lib/paytrol-people";
import { useSession } from "@/lib/session";

function CollapseButton({ label }: { label: string }) {
  const { setExpanded } = usePageDrawer();
  return (
    <button type="button" onClick={() => setExpanded(false)} className="pt-press flex items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3 py-2">
      <ChevronDown className="h-4 w-4 text-[var(--pt-mut)]" />
      <span className="max-w-[140px] truncate text-xs font-bold text-[var(--pt-ink)]">{label}</span>
    </button>
  );
}

export default function GroupPage() {
  const router = useRouter();
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [groupId, setGroupId] = React.useState<string | null>(null);
  const [group, setGroup] = React.useState<PaytrolGroup | null>(null);
  const [trips, setTrips] = React.useState<PaytrolTrip[]>(() => readPaytrolCache(token, "trips") ?? []);
  const [balances, setBalances] = React.useState<PaytrolBalancesResponse | null>(() => readPaytrolCache(token, "balances"));
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => readPaytrolCache(token, "profile"));
  const [adding, setAdding] = React.useState(false);
  const [menu, setMenu] = React.useState(false);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    setGroupId(new URLSearchParams(window.location.search).get("id"));
  }, []);

  const load = React.useCallback(async () => {
    if (!token || !groupId) return;
    const cached = readPaytrolCache(token, "allGroups");
    const hit = cached?.groups.find((g) => g.id === groupId);
    if (hit) {
      setGroup(hit);
      setLoaded(true);
    }
    try {
      const [g, t, b, p] = await Promise.all([
        api.listAllGroups(),
        api.listTrips().catch(() => [] as PaytrolTrip[]),
        api.getBalances().catch(() => null),
        api.getProfile().catch(() => null),
      ]);
      writePaytrolCache(token, "allGroups", g);
      setGroup(g.groups.find((x) => x.id === groupId) ?? null);
      setTrips(t);
      if (b) setBalances(b);
      if (p) setProfile(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load this group.");
    } finally {
      setLoaded(true);
    }
  }, [api, token, groupId]);

  React.useEffect(() => {
    void load();
  }, [load]);
  useRealtimeEvents(["trip.", "payment.", "group."], () => void load());

  const mySub = balances?.currentSub ?? profile?.splitecoSub ?? null;
  const currency = profile?.currency || "INR";
  const mine = groupId ? netForGroup(balances, groupId, mySub) / 100 : 0;
  const groupTrips = trips.filter((t) => t.splitecoGroupId === groupId);
  const km = Math.round(groupTrips.reduce((a, t) => a + t.distanceKm, 0));
  const fuel = groupTrips.reduce((a, t) => a + t.totalCost, 0);
  const inviteUrl = balances?.groups.find((g) => g.groupId === groupId)?.splitecoUrl ?? null;
  const perPerson = React.useMemo(() => {
    if (!balances || !groupId) return new Map<string, { cents: number }>();
    const only = { ...balances, groups: balances.groups.filter((g) => g.groupId === groupId) };
    return netByPerson(only, mySub);
  }, [balances, groupId, mySub]);
  const tripsBy = React.useMemo(() => {
    const out = new Map<string, number>();
    for (const t of groupTrips) for (const p of t.participants) out.set(p.sub, (out.get(p.sub) ?? 0) + 1);
    return out;
  }, [groupTrips]);
  const members = (group?.members ?? []).filter((m) => m.userId !== mySub);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupId || !name.trim()) return;
    setBusy(true);
    try {
      const g = await api.addGroupMember(groupId, {
        displayName: name.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
      });
      setGroup(g);
      setToast(email.trim() ? `Added ${name.trim()}` : `Added ${name.trim()} as a guest`);
      setName("");
      setEmail("");
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (sub: string, who: string) => {
    if (!groupId || !window.confirm(`Remove ${who} from this group?`)) return;
    try {
      setGroup(await api.removeGroupMember(groupId, sub));
      setToast(`Removed ${who}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove.");
    }
  };

  const invite = async () => {
    setMenu(false);
    if (!inviteUrl) return;
    try {
      if (navigator.share) {
        await navigator.share({ title: group?.name ?? "Paytrol group", url: inviteUrl });
        return;
      }
      await navigator.clipboard.writeText(inviteUrl);
      setToast("Invite link copied");
    } catch {
      /* share sheet dismissed */
    }
  };

  const stopTracking = async () => {
    setMenu(false);
    if (!groupId || !window.confirm("Hide this group from Paytrol? It stays in SplitEco.")) return;
    try {
      await api.untrackGroup(groupId);
      router.push("/friends");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hide group.");
    }
  };

  const newTripHref = groupId ? `/home?group=${encodeURIComponent(groupId)}` : "/home";
  const action =
    "pt-press flex items-center justify-center gap-1.5 rounded-xl border border-[var(--pt-raise-line)] bg-[var(--pt-raise)] py-2.5 text-xs font-semibold text-[var(--pt-ink)] shadow-sm";

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <PageDrawer
        resting={
          <>
            <Link href="/friends" aria-label="Back to friends" className="pt-rb pt-press">
              <ChevronLeft className="h-5 w-5" />
            </Link>
            <h1 className="pt-display text-base font-bold">Group</h1>
            <button type="button" aria-label="Group options" onClick={() => setMenu(true)} className="pt-rb pt-press">
              <MoreVertical className="h-4 w-4" />
            </button>
          </>
        }
        expandedBar={
          <>
            <CollapseButton label={group?.name ?? "Group"} />
            <Link href={newTripHref} className="pt-btn pt-primary h-9 px-4 text-xs">
              <Plus className="h-3.5 w-3.5" /> Trip
            </Link>
          </>
        }
        hero={
          <>
            <div className="px-5 pb-4">
              <div className="pt-iri p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  {group ? <h2 className="truncate text-xl font-bold">{group.name}</h2> : <SkeletonBlock className="h-6 w-36" />}
                  <div className="flex shrink-0 items-center -space-x-1.5">
                    {(group?.members ?? []).slice(0, 4).map((m) => (
                      <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="xs" className="h-7 w-7 ring-2 ring-white ptdark:ring-[#1c1c1f]" />
                    ))}
                  </div>
                </div>
                <span className="text-xs font-medium text-[var(--pt-mut)]">{mine < 0 ? "You owe" : "You get back"}</span>
                <div className="pt-money mb-3 mt-0.5 text-[32px] leading-tight">
                  {loaded ? <Money amount={Math.abs(mine)} currency={currency} /> : <SkeletonBlock className="my-1 h-8 w-32" />}
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/60 pt-2.5 text-xs tabular-nums text-[var(--pt-mut)] ptdark:border-white/10">
                  <span>
                    Trips <strong className="text-[var(--pt-ink)]">{groupTrips.length}</strong>
                  </span>
                  <span>
                    Driven <strong className="text-[var(--pt-ink)]">{km} km</strong>
                  </span>
                  <span>
                    Fuel <strong className="text-[var(--pt-ink)]">{money(fuel, currency, true)}</strong>
                  </span>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5 px-5 pb-3 text-center">
              <button type="button" onClick={() => { setError(null); setAdding(true); }} className={action}>
                <UserPlus className="h-4 w-4" /> Add
              </button>
              <Link href="/balances" className={action}>
                <Wallet className="h-4 w-4" /> Settle
              </Link>
              {inviteUrl ? (
                <button type="button" onClick={() => void invite()} className={action}>
                  <Share2 className="h-4 w-4" /> Invite
                </button>
              ) : (
                <button type="button" onClick={() => void stopTracking()} className={action}>
                  <EyeOff className="h-4 w-4" /> Hide
                </button>
              )}
            </div>
            <div className="px-5 pb-4">
              <Link href={newTripHref} className="pt-btn pt-primary h-12 w-full text-sm shadow-lg">
                <Car className="h-4 w-4" /> New trip with this group
              </Link>
            </div>
          </>
        }
      >
        {error && <p className="py-3 text-center text-sm text-[var(--pt-neg)]">{error}</p>}
        {!loaded ? (
          <SkeletonRows rows={4} label="Loading members" />
        ) : members.length === 0 ? (
          <div className="pt-pop py-10 text-center">
            <p className="pt-display font-bold">Just you so far</p>
            <button type="button" onClick={() => { setError(null); setAdding(true); }} className="pt-btn pt-tint mt-3">
              <UserPlus className="h-4 w-4" /> Add people
            </button>
          </div>
        ) : (
          members.map((m, idx) => {
            const n = (perPerson.get(m.userId)?.cents ?? 0) / 100;
            const count = tripsBy.get(m.userId) ?? 0;
            return (
              <div key={m.userId} style={{ "--i": idx } as React.CSSProperties} className="pt-stagger flex items-center justify-between gap-2 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-[15px] font-semibold">{m.displayName}</p>
                      {m.isPlaceholder && (
                        <span className="rounded-md bg-[var(--pt-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pt-mut)]">Guest</span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--pt-mut)]">
                      {count} trip{count === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <div className="text-right">
                    {Math.abs(n) < 0.005 ? (
                      <span className="text-xs font-semibold text-[var(--pt-faint)]">Settled</span>
                    ) : (
                      <>
                        <p className="pt-display text-[15px] font-bold tabular-nums">{money(Math.abs(n), currency)}</p>
                        <p className={`text-[11px] font-semibold ${n > 0 ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>{n > 0 ? "Owes" : "You owe"}</p>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${m.displayName}`}
                    onClick={() => void remove(m.userId, m.displayName)}
                    className="pt-press grid h-8 w-8 place-items-center rounded-lg text-[var(--pt-faint)] hover:bg-[var(--pt-soft)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </PageDrawer>

      <Sheet open={adding} onClose={() => setAdding(false)} title={`Add to ${group?.name ?? "group"}`}>
        <form onSubmit={add} className="space-y-3">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" className="pt-field" />
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (leave empty for a guest rider)" aria-label="Email" className="pt-field" />
          {error && <p role="alert" className="text-sm text-[var(--pt-neg)]">{error}</p>}
          <button type="submit" disabled={busy || !name.trim()} className="pt-btn pt-primary h-12 w-full text-sm disabled:opacity-50">
            {busy ? "Adding…" : "Add"}
          </button>
        </form>
      </Sheet>

      <Sheet open={menu} onClose={() => setMenu(false)} title={group?.name ?? "Group"}>
        <div className="space-y-2">
          {inviteUrl && (
            <button type="button" onClick={() => void invite()} className="pt-btn pt-tint h-12 w-full justify-start text-sm">
              <Share2 className="h-4 w-4" /> Share invite link
            </button>
          )}
          <button type="button" onClick={() => void stopTracking()} className="pt-btn pt-tint h-12 w-full justify-start text-sm text-[var(--pt-neg)]">
            <EyeOff className="h-4 w-4" /> Hide from Paytrol
          </button>
        </div>
      </Sheet>
    </MobileShell>
  );
}
