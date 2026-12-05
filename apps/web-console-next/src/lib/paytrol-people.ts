import type { PaytrolBalancesResponse, PaytrolGroup, PaytrolTrip } from "@saas/contracts/paytrol";

/** Someone you split fuel with: a member of a tracked group or a rider on a trip. */
export type PaytrolFriend = {
  sub: string;
  displayName: string;
  avatarUrl: string | null;
  email: string | null;
  /** Not on SplitEco yet — tracked by name. */
  isGuest: boolean;
  /** Positive: they owe you. Negative: you owe them. In cents. */
  netCents: number;
  currency: string;
  lastTrip: PaytrolTrip | null;
  groupIds: string[];
};

/** Net between me and each other person, from the balances' suggested transfers. */
export function netByPerson(balances: PaytrolBalancesResponse | null, mySub: string | null) {
  const out = new Map<string, { cents: number; currency: string }>();
  if (!balances || !mySub) return out;
  for (const g of balances.groups) {
    for (const t of g.transfers) {
      if (t.toUserId === mySub && t.fromUserId !== mySub) {
        const cur = out.get(t.fromUserId) ?? { cents: 0, currency: t.currency };
        cur.cents += t.amountCents;
        out.set(t.fromUserId, cur);
      } else if (t.fromUserId === mySub && t.toUserId !== mySub) {
        const cur = out.get(t.toUserId) ?? { cents: 0, currency: t.currency };
        cur.cents -= t.amountCents;
        out.set(t.toUserId, cur);
      }
    }
  }
  return out;
}

/** My net in one group: positive means I get money back. In cents. */
export function netForGroup(balances: PaytrolBalancesResponse | null, groupId: string, mySub: string | null) {
  if (!balances || !mySub) return 0;
  let net = 0;
  for (const g of balances.groups) {
    if (g.groupId !== groupId) continue;
    for (const t of g.transfers) {
      if (t.toUserId === mySub) net += t.amountCents;
      else if (t.fromUserId === mySub) net -= t.amountCents;
    }
  }
  return net;
}

export function buildFriends(
  groups: PaytrolGroup[],
  trips: PaytrolTrip[],
  balances: PaytrolBalancesResponse | null,
  mySub: string | null,
  currency: string,
): PaytrolFriend[] {
  const map = new Map<string, PaytrolFriend>();
  const touch = (sub: string, name: string, extra: Partial<PaytrolFriend> = {}) => {
    if (!sub || sub === mySub) return null;
    let f = map.get(sub);
    if (!f) {
      f = {
        sub,
        displayName: name,
        avatarUrl: null,
        email: null,
        isGuest: false,
        netCents: 0,
        currency,
        lastTrip: null,
        groupIds: [],
      };
      map.set(sub, f);
    }
    Object.assign(f, Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined && v !== null)));
    return f;
  };
  for (const g of groups) {
    for (const m of g.members) {
      const f = touch(m.userId, m.displayName, {
        avatarUrl: m.avatarUrl ?? null,
        email: m.email,
        isGuest: m.isPlaceholder,
      });
      if (f && !f.groupIds.includes(g.id)) f.groupIds.push(g.id);
    }
  }
  const byRecency = [...trips].sort((a, b) =>
    (b.tripDate ?? b.createdAt).localeCompare(a.tripDate ?? a.createdAt),
  );
  for (const t of byRecency) {
    for (const p of t.participants) {
      const f = touch(p.sub, p.displayName);
      if (f && !f.lastTrip) f.lastTrip = t;
    }
  }
  for (const [sub, n] of netByPerson(balances, mySub)) {
    const f = map.get(sub);
    if (f) {
      f.netCents = n.cents;
      f.currency = n.currency;
    }
  }
  return [...map.values()].sort((a, b) => {
    const at = a.lastTrip ? (a.lastTrip.tripDate ?? a.lastTrip.createdAt) : "";
    const bt = b.lastTrip ? (b.lastTrip.tripDate ?? b.lastTrip.createdAt) : "";
    if (at !== bt) return bt.localeCompare(at);
    return a.displayName.localeCompare(b.displayName);
  });
}

export function shortWhen(trip: PaytrolTrip): string {
  const day = (trip.tripDate ?? trip.createdAt).slice(0, 10);
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (day === iso(today)) return "Today";
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (day === iso(y)) return "Yesterday";
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** The person's real name for greetings; never an email or a handle. */
export function displayNameOf(profile: { displayName?: string | null; email?: string | null } | null): string {
  const raw = (profile?.displayName ?? "").trim();
  if (raw && !raw.includes("@")) return raw;
  const local = (profile?.email ?? raw).split("@")[0] ?? "";
  const words = local.replace(/[._-]+/g, " ").replace(/\d+/g, " ").trim();
  if (!words) return "You";
  return words
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** "Good morning" / "Good afternoon" / "Good evening" for the local time. */
export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 5) return "Good evening";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}
