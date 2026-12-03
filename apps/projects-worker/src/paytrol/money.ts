// Money and trip helpers — integer paise/cents arithmetic so shares always
// sum exactly to the trip total with zero floating-point drift.

export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return minor / 100;
}

export function roundMoney(amount: number): number {
  return fromMinorUnits(toMinorUnits(amount));
}

export function computeTripCost(distanceKm: number, avgMileageKmpl: number, fuelPricePerLiter: number) {
  const fuelUsedLiters = avgMileageKmpl > 0 ? distanceKm / avgMileageKmpl : 0;
  return {
    fuelUsedLiters: Math.round(fuelUsedLiters * 1000) / 1000,
    totalCost: roundMoney(fuelUsedLiters * fuelPricePerLiter),
  };
}

export function splitEqually(totalCost: number, count: number): number[] {
  if (count <= 0) return [];
  const totalMinor = toMinorUnits(totalCost);
  const base = Math.floor(totalMinor / count);
  const remainder = totalMinor - base * count;
  return Array.from({ length: count }, (_, index) => fromMinorUnits(base + (index < remainder ? 1 : 0)));
}

export function splitByPercentages(totalCost: number, percentages: number[]): number[] | null {
  if (percentages.length === 0) return null;
  if (percentages.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const percentTotal = percentages.reduce((sum, v) => sum + v, 0);
  if (Math.abs(percentTotal - 100) > 0.001) return null;

  const totalMinor = toMinorUnits(totalCost);
  const exact = percentages.map((v) => (totalMinor * v) / 100);
  const floored = exact.map((v) => Math.floor(v));
  let leftover = totalMinor - floored.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((v, index) => ({ index, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    leftover -= 1;
  }
  return floored.map(fromMinorUnits);
}

/**
 * Split a total proportionally by each rider's kilometres (largest-remainder
 * rounding so shares always sum exactly to totalCost).
 */
export function splitByDistances(totalCost: number, kms: number[]): number[] | null {
  if (kms.length === 0) return null;
  if (kms.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const totalKm = kms.reduce((sum, v) => sum + v, 0);
  if (totalKm <= 0) return null;

  const totalMinor = toMinorUnits(totalCost);
  const exact = kms.map((km) => (totalMinor * km) / totalKm);
  const floored = exact.map((v) => Math.floor(v));
  let leftover = totalMinor - floored.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((v, index) => ({ index, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    leftover -= 1;
  }
  return floored.map(fromMinorUnits);
}

export function cleanTripName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ").slice(0, 80);
  return trimmed || null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanTripDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return trimmed;
}

export interface PaytrolBalanceTripInput {
  creatorSub: string;
  creatorName: string;
  participants: Array<{
    sub: string;
    displayName: string;
    shareAmount: number;
  }>;
}

export interface ComputedGroupBalance {
  members: Array<{
    userId: string;
    displayName: string;
    balances: Array<{ currency: string; amountCents: number }>;
  }>;
  transfers: Array<{
    fromUserId: string;
    fromName: string;
    toUserId: string;
    toName: string;
    currency: string;
    amountCents: number;
  }>;
}

export interface PaytrolBalanceSettlementInput {
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}

/**
 * Computes net fuel balances and simplified settlement transfers strictly from
 * Paytrol trips and Paytrol settlements (ignoring any unrelated expenses in SplitEco).
 */
export function computePaytrolGroupBalances(
  trips: PaytrolBalanceTripInput[],
  currency = "INR",
  settlements: PaytrolBalanceSettlementInput[] = [],
): ComputedGroupBalance {
  const netByUser = new Map<string, number>();
  const nameByUser = new Map<string, string>();

  for (const trip of trips) {
    if (!trip.creatorSub) continue;
    if (trip.creatorName) nameByUser.set(trip.creatorSub, trip.creatorName);

    for (const p of trip.participants) {
      if (!p.sub) continue;
      if (p.displayName && !nameByUser.has(p.sub)) {
        nameByUser.set(p.sub, p.displayName);
      }
      const shareMinor = toMinorUnits(p.shareAmount);
      if (shareMinor <= 0 || p.sub === trip.creatorSub) continue;
      // Participant owes creator
      netByUser.set(trip.creatorSub, (netByUser.get(trip.creatorSub) ?? 0) + shareMinor);
      netByUser.set(p.sub, (netByUser.get(p.sub) ?? 0) - shareMinor);
    }
  }

  // Apply recorded Paytrol settlements: fromUserId paid toUserId
  for (const s of settlements) {
    if (!s.fromUserId || !s.toUserId || s.fromUserId === s.toUserId) continue;
    const amt = Math.round(s.amountCents);
    if (amt <= 0) continue;
    netByUser.set(s.fromUserId, (netByUser.get(s.fromUserId) ?? 0) + amt);
    netByUser.set(s.toUserId, (netByUser.get(s.toUserId) ?? 0) - amt);
  }

  const members = [...netByUser.entries()]
    .map(([userId, amountCents]) => ({
      userId,
      displayName: nameByUser.get(userId) ?? "Rider",
      balances: [{ currency, amountCents }],
    }))
    .sort((a, b) => (b.balances[0]?.amountCents ?? 0) - (a.balances[0]?.amountCents ?? 0));

  const debtors = [...netByUser.entries()]
    .filter(([, amt]) => amt < 0)
    .map(([userId, amt]) => ({ userId, remaining: -amt }))
    .sort((a, b) => b.remaining - a.remaining);

  const creditors = [...netByUser.entries()]
    .filter(([, amt]) => amt > 0)
    .map(([userId, amt]) => ({ userId, remaining: amt }))
    .sort((a, b) => b.remaining - a.remaining);

  const transfers: ComputedGroupBalance["transfers"] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const d = debtors[di]!;
    const c = creditors[ci]!;
    const pay = Math.min(d.remaining, c.remaining);
    if (pay > 0) {
      transfers.push({
        fromUserId: d.userId,
        fromName: nameByUser.get(d.userId) ?? "Rider",
        toUserId: c.userId,
        toName: nameByUser.get(c.userId) ?? "Rider",
        currency,
        amountCents: pay,
      });
    }
    d.remaining -= pay;
    c.remaining -= pay;
    if (d.remaining <= 0) di += 1;
    if (c.remaining <= 0) ci += 1;
  }

  return { members, transfers };
}
