"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, EyeOff, HandCoins, Plus, UserPlus, X } from "lucide-react";
import type { PaytrolBalancesResponse, PaytrolGroup, PaytrolProfile, PaytrolTrip } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { netByPerson, netForGroup } from "@/lib/paytrol-people";
import { useSession } from "@/lib/session";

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
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setGroupId(new URLSearchParams(window.location.search).get("id"));
  }, []);

  const load = React.useCallback(async () => {
    if (!token || !groupId) return;
    const cached = readPaytrolCache(token, "allGroups");
    const hit = cached?.groups.find((g) => g.id === groupId);
    if (hit) setGroup(hit);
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
    }
  }, [api, token, groupId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const mySub = balances?.currentSub ?? profile?.splitecoSub ?? null;
  const currency = profile?.currency || "INR";
  const mine = groupId ? netForGroup(balances, groupId, mySub) : 0;
  const groupTrips = trips.filter((t) => t.splitecoGroupId === groupId);
  const km = groupTrips.reduce((a, t) => a + t.distanceKm, 0);
  const fuel = groupTrips.reduce((a, t) => a + t.totalCost, 0);
  const perPerson = React.useMemo(() => {
    if (!balances || !groupId) return new Map<string, { cents: number }>();
    const only = { ...balances, groups: balances.groups.filter((g) => g.groupId === groupId) };
    return netByPerson(only, mySub);
  }, [balances, groupId, mySub]);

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
      setToast(`Added ${name.trim()}`);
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

  const stopTracking = async () => {
    if (!groupId || !window.confirm("Hide this group from Paytrol? It stays in SplitEco.")) return;
    try {
      await api.untrackGroup(groupId);
      router.push("/friends");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hide group.");
    }
  };

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />
      <header className="flex items-center justify-between pt-2">
        <Link href="/friends" aria-label="Back to friends" className="pt-rb">
          <ArrowLeft className="h-5 w-5" strokeWidth={1.8} />
        </Link>
        <span className="text-base font-semibold">Group</span>
        <span className="h-11 w-11" />
      </header>

      <section className="pt-glass mt-5 p-5">
        <span className="pt-aur -right-16 -bottom-24 h-[180px] w-[180px]" />
        <h1 className="relative truncate text-[26px] font-medium tracking-tight">{group?.name ?? "…"}</h1>
        <div className="relative mt-3 flex -space-x-2">
          {(group?.members ?? []).slice(0, 7).map((m) => (
            <Avatar key={m.userId} name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="sm" className="ring-2 ring-[var(--pt-card)]" />
          ))}
        </div>
        <p className="relative mt-4 text-sm text-[var(--pt-mut)]">{mine < 0 ? "You owe" : "You get back"}</p>
        <p className="pt-money relative text-[34px] leading-tight">{formatMoney(Math.abs(mine) / 100, currency)}</p>
        <p className="relative mt-2 text-[13px] text-[var(--pt-mut)]">
          {groupTrips.length} trips · {Math.round(km)} km · {formatMoney(fuel, currency)} fuel
        </p>
      </section>

      <div className="mt-5 grid grid-cols-3 gap-3 text-center text-[13px] font-medium">
        <button type="button" onClick={() => setAdding(true)} className="flex flex-col items-center gap-2">
          <span className="pt-rb h-14 w-14"><UserPlus className="h-6 w-6" strokeWidth={1.7} /></span>
          Add people
        </button>
        <Link href="/balances" className="flex flex-col items-center gap-2">
          <span className="pt-rb h-14 w-14"><HandCoins className="h-6 w-6" strokeWidth={1.7} /></span>
          Settle up
        </Link>
        <button type="button" onClick={() => void stopTracking()} className="flex flex-col items-center gap-2">
          <span className="pt-rb h-14 w-14"><EyeOff className="h-6 w-6" strokeWidth={1.7} /></span>
          Hide
        </button>
      </div>

      {groupId && (
        <Link href={`/home?group=${encodeURIComponent(groupId)}`} className="pt-pill pt-blk mt-5 h-14 w-full justify-center text-base font-semibold">
          <Plus className="h-5 w-5" /> New trip with this group
        </Link>
      )}

      <section className="pt-sheet -mx-[22px] mt-5 min-h-[30vh] px-[22px] pb-6 pt-2">
        <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
        <h2 className="pt-3 pb-1 text-center text-lg font-medium">Members</h2>
        {error && <p className="py-2 text-center text-sm text-[var(--pt-neg)]">{error}</p>}
        {(group?.members ?? []).map((m) => {
          const n = perPerson.get(m.userId)?.cents ?? 0;
          const isMe = m.userId === mySub;
          return (
            <div key={m.userId} className="flex items-center gap-3 py-2.5">
              <Avatar name={m.displayName} seed={m.userId} src={m.avatarUrl ?? null} size="lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">{isMe ? "You" : m.displayName}</span>
                <span className="block text-xs text-[var(--pt-mut)]">{m.isPlaceholder ? "Guest" : m.email ?? ""}</span>
              </span>
              {!isMe && n !== 0 && (
                <span className={`text-sm font-semibold tabular-nums ${n > 0 ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>
                  {n > 0 ? "+" : "−"}
                  {formatMoney(Math.abs(n) / 100, currency)}
                </span>
              )}
              {!isMe && (
                <button type="button" aria-label={`Remove ${m.displayName}`} onClick={() => void remove(m.userId, m.displayName)} className="grid h-8 w-8 place-items-center rounded-full text-[var(--pt-mut)] hover:bg-[var(--pt-soft)]">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        })}
      </section>

      {adding && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30" onClick={() => setAdding(false)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Add people"
            onSubmit={add}
            onClick={(e) => e.stopPropagation()}
            className="pt-sheet w-full max-w-md space-y-3 px-[22px] pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
          >
            <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
            <h2 className="pt-3 text-[22px] font-medium tracking-tight">Add to {group?.name}</h2>
            <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" className="h-12 w-full rounded-full bg-[var(--pt-soft)] px-5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" aria-label="Email" className="h-12 w-full rounded-full bg-[var(--pt-soft)] px-5 text-[15px] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]" />
            <button type="submit" disabled={busy || !name.trim()} className="pt-pill pt-blk h-14 w-full justify-center text-base font-semibold disabled:opacity-50">
              {busy ? "Adding…" : "Add"}
            </button>
          </form>
        </div>
      )}
    </MobileShell>
  );
}
